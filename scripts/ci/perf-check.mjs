#!/usr/bin/env node
// Performance budget check (M1-CI-05; M5 operations added by M5-QA-01, AUDIT B.76). Dependency-free: Node >= 22
// (global fetch), no npm install.
//
// Drives a RUNNING stack (docker compose, see scripts/ci/compose-smoke.sh) with N concurrent
// connections for D seconds per endpoint, computes p50/p95/p99 and fails when an endpoint breaches the
// p95 budget in scripts/ci/perf-budgets.json or exceeds its error-rate limit.
//
//   node scripts/ci/perf-check.mjs                          # defaults below
//   PERF_BASE_URL=http://127.0.0.1:3130 PERF_DURATION=10 node scripts/ci/perf-check.mjs
//   PERF_ONLY='^(report|overview)' node scripts/ci/perf-check.mjs   # a subset by name (regular expression)
//
// Environment (all optional):
//   PERF_BASE_URL         API base URL                                  (default http://127.0.0.1:3000)
//   PERF_DURATION         seconds of load per endpoint                  (default 10)
//   PERF_CONNECTIONS      concurrent connections                        (default 10; an endpoint's own
//                         `connections` in the budgets file lowers it for that endpoint)
//   PERF_WARMUP           warm-up requests per endpoint, not measured   (default 20)
//   PERF_BUDGET_SCALE     multiplies every p95 budget (slow laptop: 2)  (default 1)
//   PERF_EMAIL/PASSWORD   login of the `viewer` principal               (default viewer@acme.example / demo password)
//   PERF_MANAGER_EMAIL    the `manager` principal (reports, licences, audit log; default admin@acme.example,
//                         the demo Asset manager)
//   PERF_OWNER_EMAIL      the `owner` principal (webhooks, API keys; default owner@acme.example), signed in with
//   PERF_OWNER_TOTP       the demo Owner's TOTP secret (base32; default the public demo secret of the seed)
//   PERF_REQUIRE_REGISTRY 1 = a `requires: registry` or `requires: m5` endpoint that cannot run is a FAILURE
//                         (default 0: skipped)
//   PERF_ONLY             only the endpoints whose name matches this regular expression
//   PERF_BUDGETS          budgets file                                  (default scripts/ci/perf-budgets.json)
//   PERF_OUT              results JSON path                             (default perf-results.json)
//   PERF_SEARCH_TERM / PERF_ASSET_TAG   override the values derived from the first listed asset
//   GITHUB_STEP_SUMMARY   when set, a Markdown table is appended (the CI job summary = the trend record)
//
// Principals (`as` in the budgets file; default `viewer`): `viewer`, `manager`, `owner` sign in with a session
// cookie; `apikey` is an API key the owner creates at the start (scopes asset:read, report:read, license:read) and
// revokes at the end, sent as `Authorization: Bearer`, so the key lookup and the organisation's rate limiter
// (ED-75) are on the measured path. The stack must allow the load: RATE_LIMIT_PER_MINUTE high enough (perf.yml sets
// 1,000,000), or the key's requests answer 429 and the endpoint fails on its error rate.
//
// The seed size (2 x 50,000 assets, and with PERF_M5=1 the M5 data model of perf-seed-m5.sql) is the job's
// responsibility (scripts/ci/perf-seed.sh runs before this script); the script only reports what it measured
// and which tenant it measured it as.

import { createHmac } from 'node:crypto';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const env = process.env;
const num = (name, dflt) => {
  const v = Number(env[name]);
  return Number.isFinite(v) && env[name] !== '' && env[name] !== undefined ? v : dflt;
};

const BASE = (env.PERF_BASE_URL ?? 'http://127.0.0.1:3000').replace(/\/+$/, '');
const DURATION_S = num('PERF_DURATION', 10);
const CONNECTIONS = num('PERF_CONNECTIONS', 10);
const WARMUP = num('PERF_WARMUP', 20);
const SCALE = num('PERF_BUDGET_SCALE', 1);
const REQUIRE_REGISTRY = env.PERF_REQUIRE_REGISTRY === '1';
// On GitHub Actions each failure is also written as an error annotation: annotations are readable without signing
// in (the run's log is not), so the nightly's failures can be read from the public API (AUDIT B.150).
const annotate = (msg) => {
  if (env.GITHUB_ACTIONS === 'true')
    console.log(
      `::error title=Performance budget::${msg.replace(/%/g, '%25').replace(/\r?\n/g, '%0A')}`,
    );
};
const ONLY = env.PERF_ONLY ? new RegExp(env.PERF_ONLY) : null;
// Dev/demo password and TOTP secret of the seed (apps/api/src/auth/demo-credentials.ts). Not secrets.
const PASSWORD = env.PERF_PASSWORD ?? 'Demo-Passw0rd-2026';
const LOGINS = {
  viewer: env.PERF_EMAIL ?? 'viewer@acme.example',
  manager: env.PERF_MANAGER_EMAIL ?? 'admin@acme.example',
  owner: env.PERF_OWNER_EMAIL ?? 'owner@acme.example',
};
const OWNER_TOTP = env.PERF_OWNER_TOTP ?? 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
const BUDGETS_FILE = resolve(env.PERF_BUDGETS ?? resolve(here, 'perf-budgets.json'));
const OUT = resolve(env.PERF_OUT ?? 'perf-results.json');

function percentile(sorted, p) {
  if (sorted.length === 0) return NaN;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}
const round = (n) => (Number.isFinite(n) ? Math.round(n * 100) / 100 : null);

/** RFC 6238 TOTP (HMAC-SHA1, 6 digits, 30 s), as apps/api/src/auth/totp.ts. */
function totp(base32) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0;
  let value = 0;
  const bytes = [];
  for (const ch of base32.replace(/[\s=-]/g, '').toUpperCase()) {
    value = (value << 5) | alphabet.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const mac = createHmac('sha1', Buffer.from(bytes)).update(counter).digest();
  const o = mac[mac.length - 1] & 0x0f;
  const bin = ((mac[o] & 0x7f) << 24) | (mac[o + 1] << 16) | (mac[o + 2] << 8) | mac[o + 3];
  return String(bin % 1_000_000).padStart(6, '0');
}

const cookiesOf = (res) =>
  res.headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .join('; ');

/** Signs in and returns the request headers of the session, or null when the login is not possible. */
async function login(email) {
  const post = (path, body) =>
    fetch(`${BASE}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  let res = await post('/v1/auth/login', { email, password: PASSWORD });
  let body = await res.json().catch(() => ({}));
  if (res.ok && body.status === 'mfa_required') {
    res = await post('/v1/auth/mfa/verify', {
      challenge_id: body.mfa.challenge_id,
      method: 'totp',
      code: totp(OWNER_TOTP),
    });
    body = await res.json().catch(() => ({}));
  }
  if (!res.ok || body.status !== 'authenticated') {
    console.warn(
      `[perf] login as ${email} failed: HTTP ${res.status} ${body.status ?? body.code ?? ''}`,
    );
    return null;
  }
  // the CSRF token goes along on every request (needed only by the owner's POST and DELETE of the API key)
  return { cookie: cookiesOf(res), 'x-csrf-token': body.csrf_token };
}

/** Pulls the first item out of a list response, whatever the envelope is called. */
function firstItem(body) {
  const list = Array.isArray(body) ? body : (body?.data ?? body?.items ?? body?.results);
  return Array.isArray(list) && list.length > 0 ? list[0] : null;
}

async function request(path, headers, init = {}) {
  return fetch(`${BASE}${path}`, {
    ...init,
    headers: { accept: 'application/json', ...(headers ?? {}), ...(init.headers ?? {}) },
  });
}
async function getJson(path, headers) {
  const res = await request(path, headers);
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function runLoad(path, headers, connections) {
  for (let i = 0; i < WARMUP; i++) await (await request(path, headers)).arrayBuffer();
  const latencies = [];
  let errors = 0;
  const statuses = {};
  const deadline = performance.now() + DURATION_S * 1000;
  const started = performance.now();
  await Promise.all(
    Array.from({ length: connections }, async () => {
      while (performance.now() < deadline) {
        const t0 = performance.now();
        try {
          const res = await request(path, headers);
          await res.arrayBuffer();
          latencies.push(performance.now() - t0);
          statuses[res.status] = (statuses[res.status] ?? 0) + 1;
          if (!res.ok) errors++;
        } catch {
          errors++;
          statuses.network = (statuses.network ?? 0) + 1;
        }
      }
    }),
  );
  const elapsed = (performance.now() - started) / 1000;
  latencies.sort((a, b) => a - b);
  const total = latencies.length + (statuses.network ?? 0);
  return {
    requests: total,
    errors,
    errorRate: total === 0 ? 1 : errors / total,
    rps: round(total / elapsed),
    p50: round(percentile(latencies, 50)),
    p95: round(percentile(latencies, 95)),
    p99: round(percentile(latencies, 99)),
    max: round(latencies.at(-1)),
    statuses,
  };
}

const budgets = JSON.parse(readFileSync(BUDGETS_FILE, 'utf8'));
const results = [];
let failed = false;

console.log(
  `[perf] ${BASE}  connections=${CONNECTIONS} duration=${DURATION_S}s per endpoint  scale=${SCALE}  tenant user=${LOGINS.viewer}`,
);

const sessions = {};
/** The request headers of a principal (signs in, or creates the API key, on first use). */
async function principal(name) {
  if (name in sessions) return sessions[name];
  if (name === 'apikey') {
    const owner = await principal('owner');
    sessions.apikey = null;
    if (!owner) return null;
    const res = await request('/v1/api-keys', owner, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: `perf-check ${new Date().toISOString()}`,
        scopes: ['asset:read', 'license:read', 'report:read'],
      }),
    });
    const body = await res.json().catch(() => ({}));
    if (res.status !== 201 || !body.secret) {
      console.warn(`[perf] creating the API key failed: HTTP ${res.status} ${body.code ?? ''}`);
      return null;
    }
    sessions.apikey = { authorization: `Bearer ${body.secret}` };
    sessions.apikeyId = body.id;
    // the key lookup row is written after the tenant commit: wait until the key answers
    for (let i = 0; i < 50; i++) {
      if ((await request('/v1/assets?limit=1', sessions.apikey)).ok) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    return sessions.apikey;
  }
  sessions[name] = LOGINS[name] ? await login(LOGINS[name]) : null;
  return sessions[name];
}

const day = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const context = {
  searchTerm: env.PERF_SEARCH_TERM ?? '',
  assetTag: env.PERF_ASSET_TAG ?? '',
  from7d: day(-6),
  from90d: day(-89),
  from12m: day(-364),
  auditFrom: `${day(-30)}T00:00:00Z`,
};
let registryProbed = false;
let m5Probed = false;

/** The M5 records the budgets point at: a PERF licence, a person and an asset holding seats, the PERF webhook. */
async function probeM5() {
  const manager = await principal('manager');
  if (!manager) return;
  const lic = await getJson('/v1/licenses?limit=1&q=PERF%20licence%2000001', manager);
  const license = firstItem(lic.body);
  if (!license) return;
  context.licenseId = license.id;
  const seats = await getJson(`/v1/licenses/${license.id}/seats?limit=50`, manager);
  const list = seats.body?.data ?? [];
  context.seatPersonId = list.find((s) => s.person_id)?.person_id ?? '';
  context.seatAssetId = list.find((s) => s.asset_id)?.asset_id ?? '';
  const owner = await principal('owner');
  if (owner) {
    const hooks = await getJson('/v1/webhooks?limit=100', owner);
    const hook =
      (hooks.body?.data ?? []).find((h) => h.description === 'PERF endpoint') ??
      firstItem(hooks.body);
    context.webhookId = hook?.id ?? '';
  }
}

try {
  for (const ep of budgets.endpoints) {
    if (ONLY && !ONLY.test(ep.name)) continue;
    const budget = ep.p95Ms * SCALE;
    const as = ep.auth ? (ep.as ?? 'viewer') : null;
    const base = { name: ep.name, path: ep.path, as, budgetP95Ms: budget, requires: ep.requires };
    const skip = (reason) => {
      const status = ep.requires && REQUIRE_REGISTRY ? 'fail' : 'skipped';
      if (status === 'fail') failed = true;
      results.push({ ...base, status, reason });
      console.log(`[perf] ${ep.name.padEnd(28)} ${status.toUpperCase()}: ${reason}`);
      if (status === 'fail') annotate(`${ep.name} could not run: ${reason}`);
    };

    const headers = as ? await principal(as) : null;
    if (as && !headers) {
      skip(`no authenticated ${as} (is the demo seed on? SEED_DEMO_DATA=true)`);
      continue;
    }

    // Registry endpoints: probe once. 404/405 = the route has not landed yet.
    if (ep.requires === 'registry' && !registryProbed) {
      registryProbed = true;
      const probe = await request('/v1/assets?limit=1', await principal('viewer'));
      const body = await probe.json().catch(() => null);
      if (probe.status === 404 || probe.status === 405) {
        context.registryMissing = true;
      } else if (probe.ok) {
        const item = firstItem(body);
        if (item) {
          context.assetTag ||= String(item.asset_tag ?? item.tag ?? '');
          context.searchTerm ||= String(item.asset_tag ?? item.tag ?? item.name ?? '');
        }
      } else {
        context.registryMissing = true;
        context.registryReason = `GET /v1/assets answered ${probe.status}`;
      }
    }
    if (ep.requires === 'registry' && context.registryMissing) {
      skip(
        context.registryReason ?? 'asset registry not available yet (GET /v1/assets is not served)',
      );
      continue;
    }
    if (ep.requires === 'm5' && !m5Probed) {
      m5Probed = true;
      await probeM5();
    }

    const placeholders = [...ep.path.matchAll(/\{\{(\w+)\}\}/g)].map((x) => x[1]);
    if (placeholders.some((k) => !context[k])) {
      skip(
        `no seeded record to derive ${placeholders.filter((k) => !context[k]).join(', ')} from` +
          (ep.requires === 'm5' ? ' (seed with PERF_M5=1)' : ''),
      );
      continue;
    }
    const path = ep.path.replace(/\{\{(\w+)\}\}/g, (_, k) => encodeURIComponent(context[k]));

    const connections = Math.min(ep.connections ?? CONNECTIONS, CONNECTIONS);
    const m = await runLoad(path, headers, connections);
    const maxErr = ep.maxErrorRate ?? 0;
    const breaches = [];
    if (!(m.p95 <= budget)) breaches.push(`p95 ${m.p95} ms > budget ${budget} ms`);
    if (m.errorRate > maxErr)
      breaches.push(
        `error rate ${(m.errorRate * 100).toFixed(2)}% > ${maxErr * 100}% (${JSON.stringify(m.statuses)})`,
      );
    const status = breaches.length ? 'fail' : 'pass';
    if (status === 'fail') failed = true;
    results.push({ ...base, status, path, connections, ...m, breaches });
    console.log(
      `[perf] ${ep.name.padEnd(28)} ${status.toUpperCase()}  c=${connections} p50=${m.p50} p95=${m.p95} p99=${m.p99} max=${m.max} ms  ${m.rps} req/s  n=${m.requests} err=${m.errors}  (budget p95 ${budget} ms)` +
        (breaches.length ? `\n[perf]   ${breaches.join('; ')}` : ''),
    );
    if (status === 'fail')
      annotate(`${ep.name} (${path}, ${connections} connections): ${breaches.join('; ')}`);
  }
} finally {
  // the API key of this run is revoked (an organisation may hold 50 usable keys, ED-75)
  if (sessions.apikeyId && sessions.owner) {
    await request(`/v1/api-keys/${sessions.apikeyId}`, sessions.owner, { method: 'DELETE' }).catch(
      () => undefined,
    );
  }
}

const report = {
  timestamp: new Date().toISOString(),
  sha: env.GITHUB_SHA ?? env.GIT_SHA ?? null,
  baseUrl: BASE,
  connections: CONNECTIONS,
  durationSeconds: DURATION_S,
  budgetScale: SCALE,
  user: LOGINS.viewer,
  node: process.version,
  results,
};
writeFileSync(OUT, JSON.stringify(report, null, 2));
console.log(`[perf] wrote ${OUT}`);

if (env.GITHUB_STEP_SUMMARY) {
  const rows = results.map((r) =>
    r.status === 'skipped'
      ? `| ${r.name} | skipped | | | | ${r.budgetP95Ms} | ${r.reason} |`
      : `| ${r.name} | ${r.status} | ${r.p50 ?? ''} | ${r.p95 ?? ''} | ${r.p99 ?? ''} | ${r.budgetP95Ms} | ${r.connections} connections, ${r.rps ?? ''} req/s, ${r.errors ?? 0} errors |`,
  );
  appendFileSync(
    env.GITHUB_STEP_SUMMARY,
    [
      `### Performance budgets (${report.timestamp}, ${CONNECTIONS} connections, ${DURATION_S}s each)`,
      '',
      '| Endpoint | Result | p50 ms | p95 ms | p99 ms | p95 budget ms | Notes |',
      '|---|---|---|---|---|---|---|',
      ...rows,
      '',
    ].join('\n'),
  );
}

if (failed) {
  console.error(
    '[perf] FAILED: at least one budget was breached or a required endpoint could not run',
  );
  process.exit(1);
}
console.log('[perf] OK');
