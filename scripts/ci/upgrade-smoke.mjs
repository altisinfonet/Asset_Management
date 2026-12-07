#!/usr/bin/env node
// The custody smoke of the upgrade test (M4-REL-03, ED-64), run against one API: readiness, health, sign in as the
// demo Asset Manager (password only), list assets, check one out to a person and in again. Only routes and fields
// that exist since 0.3 are used, so the same script drives the PREVIOUS release's API (against the new schema) and
// the new one. Node >= 22, no dependencies.
//
//   node scripts/ci/upgrade-smoke.mjs http://127.0.0.1:63300 "old api, new schema"
//
// Environment: DEMO_EMAIL (default admin@acme.example), DEMO_PASSWORD (default the demo seed's password).
// Exit code 0 when every step passed; 1 otherwise (each step is printed with its HTTP status).

import { randomUUID } from 'node:crypto';

const base = (process.argv[2] ?? 'http://127.0.0.1:3000').replace(/\/$/, '');
const label = process.argv[3] ?? base;
const email = process.env.DEMO_EMAIL ?? 'admin@acme.example';
const password = process.env.DEMO_PASSWORD ?? 'Demo-Passw0rd-2026';

let failed = 0;
const step = (
  /** @type {string} */ name,
  /** @type {boolean} */ ok,
  /** @type {string} */ detail,
) => {
  if (!ok) failed++;
  console.log(
    `[upgrade-smoke] ${label}: ${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`,
  );
  return ok;
};

/** @param {string} path @param {RequestInit & { cookie?: string, csrf?: string }} [init] */
async function call(path, init = {}) {
  const headers = new Headers(init.headers);
  if (init.cookie) headers.set('cookie', init.cookie);
  if (init.csrf) headers.set('x-csrf-token', init.csrf);
  if (init.body) headers.set('content-type', 'application/json');
  const res = await fetch(`${base}${path}`, {
    ...init,
    headers,
    signal: AbortSignal.timeout(15_000),
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { res, json, text };
}

/** A problem+json or body summary for the log. @param {{ res: Response, json: any, text: string }} r */
const why = (r) =>
  `HTTP ${r.res.status}${r.json?.code ? ` ${r.json.code}` : ''}${r.json?.detail ? `: ${r.json.detail}` : r.res.ok ? '' : `: ${r.text.slice(0, 160)}`}`;
const list = (/** @type {any} */ body) =>
  Array.isArray(body?.data) ? body.data : Array.isArray(body?.items) ? body.items : [];

async function main() {
  const ready = await call('/readyz');
  step(
    'GET /readyz (the database answers, every migration of this build is applied)',
    ready.res.status === 200,
    why(ready),
  );
  const health = await call('/v1/health');
  step('GET /v1/health', health.res.ok && health.json?.status === 'ok', why(health));

  const login = await call('/v1/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
  const setCookie = login.res.headers.getSetCookie().find((c) => /^(__Host-)?at_session=/.test(c));
  const cookie = setCookie?.split(';')[0];
  const csrf = login.json?.csrf_token;
  if (
    !step(
      `sign in as ${email}`,
      login.res.status === 200 && Boolean(cookie) && Boolean(csrf),
      why(login),
    )
  )
    return;

  const me = await call('/v1/auth/me', { cookie });
  step('GET /v1/auth/me', me.res.ok && JSON.stringify(me.json).includes(email), why(me));

  const assets = await call('/v1/assets?limit=50&assigned=false&include_total=true', { cookie });
  const inStock = list(assets.json);
  if (
    !step(
      'list assets (in stock)',
      assets.res.ok && inStock.length > 0,
      `${why(assets)}, ${inStock.length} returned`,
    )
  )
    return;

  const people = await call('/v1/people?limit=5', { cookie });
  const person = list(people.json)[0];
  if (!step('list people', people.res.ok && Boolean(person?.id), why(people))) return;

  // Check out the first in-stock asset whose status allows it (lost, in-repair or archived ones answer 409).
  let out = null;
  let asset = null;
  for (const a of inStock) {
    const r = await call(`/v1/assets/${a.id}/checkout`, {
      method: 'POST',
      cookie,
      csrf,
      headers: { 'idempotency-key': randomUUID() },
      body: JSON.stringify({ person_id: person.id, note: 'upgrade test' }),
    });
    if (r.res.status === 409 && r.json?.code === 'asset-not-deployable') continue;
    out = r;
    asset = a;
    break;
  }
  if (
    !step(
      `check out ${asset?.asset_tag ?? 'an asset'} to ${person.display_name ?? person.id}`,
      Boolean(out?.res.ok),
      out ? why(out) : 'no deployable asset in stock',
    )
  )
    return;

  const after = await call(`/v1/assets?limit=5&assigned_person_id=${person.id}`, { cookie });
  step(
    'the asset lists as checked out to the person',
    after.res.ok && list(after.json).some((a) => a.id === asset.id),
    why(after),
  );

  const back = await call(`/v1/assets/${asset.id}/checkin`, {
    method: 'POST',
    cookie,
    csrf,
    headers: { 'idempotency-key': randomUUID() },
    body: JSON.stringify({ note: 'upgrade test' }),
  });
  step(`check ${asset.asset_tag ?? 'the asset'} in again`, back.res.ok, why(back));
}

try {
  await main();
} catch (err) {
  step('request', false, String(/** @type {Error} */ (err).message ?? err));
}
console.log(`[upgrade-smoke] ${label}: ${failed ? `${failed} step(s) FAILED` : 'PASS'}`);
process.exit(failed ? 1 : 0);
