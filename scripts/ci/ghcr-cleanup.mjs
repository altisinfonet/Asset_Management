#!/usr/bin/env node
// @ts-check
/**
 * Deletes old versions of our container images in GHCR (workflow .github/workflows/ghcr-cleanup.yml).
 *
 * Kept, per image: the newest KEEP versions that have a tag (at least 3; topped up with untagged ones when there are
 * fewer), and every version with a tag named in KEEP_TAGS or the tag `main`. Everything else is deleted.
 * A server may run an OLDER image than the newest three (the database image changes rarely): name its commit id in
 * KEEP_TAGS, or a later pull of it fails.
 *
 * Environment: GITHUB_TOKEN (packages: write), GITHUB_REPOSITORY (owner/repo), KEEP (default 3), KEEP_TAGS (comma or
 * space separated), DRY_RUN (anything but "false" only lists), IMAGES (default "api web site docs postgres"),
 * GITHUB_API_URL (set by Actions).
 */
import { appendFileSync } from 'node:fs';

const env = process.env;
const api = env.GITHUB_API_URL ?? 'https://api.github.com';
const [owner, repo] = (env.GITHUB_REPOSITORY ?? '').toLowerCase().split('/');
if (!env.GITHUB_TOKEN || !owner || !repo) {
  console.error('GITHUB_TOKEN and GITHUB_REPOSITORY are required');
  process.exit(2);
}
const keep = Math.max(3, Math.trunc(Number(env.KEEP)) || 3);
const keepTags = new Set(['main', ...(env.KEEP_TAGS ?? '').split(/[\s,]+/).filter(Boolean)]);
const dryRun = env.DRY_RUN !== 'false';
const images = (env.IMAGES || 'api web site docs postgres').split(/\s+/).filter(Boolean);

/** @param {string} url @param {string} [method] */
const request = (url, method = 'GET') =>
  fetch(url, {
    method,
    headers: {
      authorization: `Bearer ${env.GITHUB_TOKEN}`,
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
    },
  });

/** The package's path under its owner: an organisation or a user account. @param {string} image */
async function versionsOf(image) {
  const name = encodeURIComponent(`${repo}/${image}`);
  for (const scope of ['orgs', 'users']) {
    const base = `${api}/${scope}/${owner}/packages/container/${name}/versions`;
    const all = [];
    for (let page = 1; ; page++) {
      const res = await request(`${base}?per_page=100&page=${page}`);
      if (res.status === 404) break;
      if (!res.ok) throw new Error(`list ${image}: ${res.status} ${await res.text()}`);
      const rows = await res.json();
      all.push(...rows);
      if (rows.length < 100) return { base, all };
    }
  }
  return null;
}

const lines = [];
const say = (/** @type {string} */ line) => {
  console.log(line);
  lines.push(line);
};
let failed = false;

say(
  `Keep ${keep} newest per image, and the tags: ${[...keepTags].join(', ')}${dryRun ? ' (dry run: nothing is deleted)' : ''}`,
);
for (const image of images) {
  const found = await versionsOf(image);
  if (!found) {
    say(`${image}: no such package`);
    continue;
  }
  const versions = found.all.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  const tags = (/** @type {any} */ v) => v.metadata?.container?.tags ?? [];
  const kept = new Set(versions.filter((v) => tags(v).length > 0).slice(0, keep));
  for (const v of versions) {
    if (kept.size >= keep) break;
    kept.add(v);
  }
  for (const v of versions)
    if (tags(v).some((/** @type {string} */ t) => keepTags.has(t))) kept.add(v);
  const old = versions.filter((v) => !kept.has(v));
  say(`${image}: ${versions.length} versions, ${kept.size} kept, ${old.length} to delete`);
  for (const v of old) {
    const label = `${image} ${String(v.name).slice(0, 19)} [${tags(v).join(' ') || 'untagged'}] ${v.created_at}`;
    if (dryRun) {
      say(`  would delete ${label}`);
      continue;
    }
    const res = await request(`${found.base}/${v.id}`, 'DELETE');
    if (res.ok) say(`  deleted ${label}`);
    else {
      failed = true;
      say(`  FAILED ${res.status} ${label}: ${await res.text()}`);
    }
  }
}
if (env.GITHUB_STEP_SUMMARY) {
  appendFileSync(
    env.GITHUB_STEP_SUMMARY,
    `### GHCR clean-up\n\n\`\`\`\n${lines.join('\n')}\n\`\`\`\n`,
  );
}
// not process.exit: on Windows it can crash node while the connections of fetch are still closing
process.exitCode = failed ? 1 : 0;
