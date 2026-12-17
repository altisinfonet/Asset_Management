#!/usr/bin/env node
// @ts-check
/**
 * DAST helper (M6-SEC-03, AUDIT B.119): signs in to the scan stack as the seeded demo Administrator (the Owner,
 * owner@acme.example, with the demo seed's DEV password and its demo TOTP secret, apps/api/src/auth/demo-credentials.ts;
 * neither is a secret) and creates an API key holding every permission of the contract that a key may hold, so ZAP's
 * API scan reaches the operations behind authentication. Prints the key's secret on stdout (nothing else); the key
 * lives only as long as the throw-away stack of scripts/ci/dast.sh. Never point this at a real installation.
 *
 * Usage: node scripts/ci/dast-api-key.mjs <api base URL> [contract path]
 * Env:   DEMO_PASSWORD, DEMO_TOTP_SECRET (default: the demo seed's), DAST_EMAIL (default owner@acme.example)
 */
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';

const base = (process.argv[2] ?? 'http://127.0.0.1:3000').replace(/\/+$/, '');
const contract = process.argv[3] ?? 'docs/engineering/openapi.yaml';
const email = process.env.DAST_EMAIL ?? 'owner@acme.example';
const password = process.env.DEMO_PASSWORD ?? 'Demo-Passw0rd-2026';
const totpSecret = process.env.DEMO_TOTP_SECRET ?? 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';

/** @param {string} message */
function fail(message) {
  console.error(`dast-api-key: ${message}`);
  process.exit(1);
}

/** RFC 6238 TOTP (HMAC-SHA1, 6 digits, 30 s), as apps/api/src/auth/totp.ts. @param {string} base32 */
function totp(base32) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0;
  let value = 0;
  /** @type {number[]} */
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
  const o = /** @type {number} */ (mac[mac.length - 1]) & 0x0f;
  const bin =
    /** @type {number} */ ((mac[o] & 0x7f) << 24) |
    /** @type {number} */ (mac[o + 1] << 16) |
    /** @type {number} */ (mac[o + 2] << 8) |
    /** @type {number} */ (mac[o + 3]);
  return String(bin % 1_000_000).padStart(6, '0');
}

/** @param {string} path @param {unknown} body */
const post = (path, body) =>
  fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

let login = await post('/v1/auth/login', { email, password });
if (login.status !== 200) fail(`sign-in answered ${login.status}: ${await login.text()}`);
let signedIn =
  /** @type {{ status?: string, csrf_token?: string, mfa?: { challenge_id: string } }} */ (
    await login.json()
  );
if (signedIn.status === 'mfa_required' && signedIn.mfa) {
  login = await post('/v1/auth/mfa/verify', {
    challenge_id: signedIn.mfa.challenge_id,
    method: 'totp',
    code: totp(totpSecret),
  });
  if (login.status !== 200) fail(`the second step answered ${login.status}: ${await login.text()}`);
  signedIn = await login.json();
}
const csrf = signedIn.csrf_token;
const cookie = (login.headers.getSetCookie?.() ?? [])
  .map((c) => c.split(';')[0])
  .find((c) => /^(__Host-)?at_session=/.test(c ?? ''));
if (!csrf || !cookie) fail('sign-in gave no session cookie or CSRF token');

// every permission the contract names, but never apikey:manage (refused for keys) and no wildcard
const permissions = [
  ...new Set(
    [...readFileSync(contract, 'utf8').matchAll(/x-permission:\s*['"]?([a-z_]+:[a-z_]+)/g)].map(
      (m) => /** @type {string} */ (m[1]),
    ),
  ),
]
  .filter((p) => p !== 'apikey:manage')
  .sort();

/** @param {string[]} scopes */
async function create(scopes) {
  return fetch(`${base}/v1/api-keys`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      cookie: /** @type {string} */ (cookie),
      'x-csrf-token': /** @type {string} */ (csrf),
    },
    body: JSON.stringify({ name: `DAST ${new Date().toISOString()}`, scopes }),
  });
}

let scopes = permissions;
let res = await create(scopes);
// a scope the catalogue does not offer to a key comes back by its index: leave those out once
if (res.status === 422 || res.status === 403) {
  const problem = /** @type {{ errors?: Array<{ pointer?: string }>, detail?: string }} */ (
    await res.json()
  );
  const bad = new Set(
    (problem.errors ?? [])
      .map((e) => /^\/scopes\/(\d+)$/.exec(e.pointer ?? '')?.[1])
      .filter(Boolean)
      .map(Number),
  );
  scopes = scopes.filter((s, i) => !bad.has(i) && !(problem.detail ?? '').includes(s));
  res = await create(scopes);
}
if (res.status !== 201) fail(`creating the key answered ${res.status}: ${await res.text()}`);
const { secret } = /** @type {{ secret?: string }} */ (await res.json());
if (!secret) fail('the answer carried no secret');
console.error(`dast-api-key: key with ${scopes.length} scopes for ${email}`);
process.stdout.write(`${secret}\n`);
