#!/usr/bin/env node
// `expo install --check`, aware of the supply-chain wait for new releases (pnpm minimumReleaseAge).
//
// Expo publishes patch releases of the SDK packages often; `expo install --check` fails the moment one is out,
// although our install policy deliberately waits before taking a brand-new release. This runs the same check and
// FAILS only when an expected version has been on npm for more than GRACE_DAYS (we are really behind the SDK);
// a newer release than that is a warning (take it at the next dependency update, once it may be installed).
// 21 days (founder 2026-12-21, was 7): our rule is to install a release only once it is 14 days old, plus a week to
// do the update. Fewer than 14 would demand a version we may not install yet.
//
// Run from apps/mobile: node ../../scripts/ci/expo-versions.mjs
import { spawnSync } from 'node:child_process';

const GRACE_DAYS = Number(process.env.EXPO_VERSIONS_GRACE_DAYS ?? 21);

const run = spawnSync('npx', ['expo', 'install', '--check'], {
  encoding: 'utf8',
  shell: process.platform === 'win32',
});
const output = `${run.stdout ?? ''}${run.stderr ?? ''}`;
if (run.status === 0) {
  console.log('expo install --check: every package matches the SDK.');
  process.exit(0);
}

// "  expo@58.1.1 - expected version: ~58.1.2"
const outdated = [...output.matchAll(/^\s*(\S+)@(\S+) - expected version: [~^]?(\S+)\s*$/gm)].map(
  ([, name, installed, expected]) => ({ name, installed, expected }),
);
if (outdated.length === 0) {
  // a failure that is not about versions (network, config): show it and fail
  console.error(output);
  process.exit(run.status ?? 1);
}

let failed = false;
for (const pkg of outdated) {
  const res = await fetch(`https://registry.npmjs.org/${pkg.name.replace('/', '%2f')}`);
  const published = res.ok ? (await res.json()).time?.[pkg.expected] : undefined;
  const days = published ? (Date.now() - Date.parse(published)) / 86_400_000 : Infinity;
  const line = `${pkg.name} ${pkg.installed} -> ${pkg.expected} (published ${published ?? 'unknown'}, ${
    Number.isFinite(days) ? days.toFixed(1) : '?'
  } days ago)`;
  if (days > GRACE_DAYS) {
    failed = true;
    console.log(`::error::Behind the Expo SDK for more than ${GRACE_DAYS} days: ${line}`);
  } else {
    console.log(`::warning::New Expo release, update at the next dependency update: ${line}`);
  }
}
process.exit(failed ? 1 : 0);
