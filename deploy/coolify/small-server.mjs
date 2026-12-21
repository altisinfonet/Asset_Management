#!/usr/bin/env node
// @ts-check
/**
 * Makes the compose files of a small SHARED server from the full ones (ED-104; runbook deploy-coolify.md, "A small shared
 * server for testing"). Coolify takes one compose file and builds every service that has `build:` in it, so a server that
 * must never build needs a file without it. A second file written by hand would drift from the first; this one is made:
 *
 *   docker-compose.yml     -> small-server.yml                    .env.example          -> small-server.env.example
 *   database.yml           -> small-server-database.yml           database.env.example  -> small-server-database.env.example
 *
 * The only differences: no `build:`, our images come from GitHub's registry under a REQUIRED tag (the commit), and the
 * numbers of APP and DATABASE below. Everything else, comments included, is copied.
 *
 *   node deploy/coolify/small-server.mjs            write the four files
 *   node deploy/coolify/small-server.mjs --check    fail when one is out of date or could build (CI)
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

/** Where CI's publish jobs put the images (.github/workflows/ci.yml). */
const REGISTRY = 'ghcr.io/altisinfonet/asset_management';

/**
 * The small server's values: the defaults in the compose file and the lines of the env example. Measured in AUDIT B.145.
 * @type {Record<string, string>}
 */
const SHARED = {
  // half of Docker's 1024: when every CPU is busy the neighbours get theirs first
  CPU_SHARES: '512',
  // when the SERVER runs out of memory the kernel stops our containers before a neighbour's
  OOM_SCORE_ADJ: '500',
};
/** @type {Record<string, string>} */
const APP = {
  ...SHARED,
  API_CPUS: '1.5',
  API_MEMORY: '512M',
  API_NODE_OPTIONS: '--max-old-space-size=320',
  WORKER_CPUS: '1',
  WORKER_MEMORY: '448M',
  WORKER_NODE_OPTIONS: '--max-old-space-size=288',
  SCHEDULER_MEMORY: '448M',
  SCHEDULER_NODE_OPTIONS: '--max-old-space-size=288',
  CLAMAV_MEMORY: '1408M',
  DB_POOL_MAX: '10',
  PGBOUNCER_POOL_SIZE: '12',
  PGBOUNCER_MAX_DB_CONNECTIONS: '30',
};
/** @type {Record<string, string>} */
const DATABASE = {
  ...SHARED,
  // below the app's: losing the database hurts more than losing a worker
  OOM_SCORE_ADJ: '250',
  PG_CPUS: '1.5',
  PG_MEMORY: '768M',
  PG_SHARED_BUFFERS: '192MB',
  PG_EFFECTIVE_CACHE_SIZE: '512MB',
  PG_WORK_MEM: '4MB',
  PG_MAINTENANCE_WORK_MEM: '64MB',
  PG_MAX_PARALLEL_WORKERS_PER_GATHER: '0',
  PG_MAX_WAL_SIZE: '1GB',
  PG_MAX_CONNECTIONS: '50',
  PG_SHM_SIZE: '128mb',
  BACKUP_PROCESS_MAX: '1',
};

const HEADER = (/** @type {string} */ source) =>
  `# MADE BY deploy/coolify/small-server.mjs FROM ${source}: never edit it here (CI compares).\n` +
  `# For a small server shared with other projects (ED-104): no image is built there, GitHub builds and the server pulls,\n` +
  `# and the limits are smaller. Runbook: deploy-coolify.md, "A small shared server for testing".\n#\n`;

/** Replaces every occurrence; a text that is not there means the source changed: stop instead of making a wrong file. */
function swap(
  /** @type {string} */ text,
  /** @type {string | RegExp} */ from,
  /** @type {string} */ to,
) {
  let found = false;
  const out = text.replaceAll(from, () => {
    found = true;
    return to;
  });
  if (!found) throw new Error(`small-server.mjs: nothing matches ${from}; update the script`);
  return out;
}

/** Removes each `build:` with everything indented below it. */
function withoutBuild(/** @type {string} */ text) {
  /** @type {string[]} */
  const kept = [];
  let depth = -1;
  for (const line of text.split('\n')) {
    const indent = line.search(/\S/);
    if (depth >= 0 && indent > depth) continue;
    depth = /^\s+build:\s*$/.test(line) ? indent : -1;
    if (depth < 0) kept.push(line);
  }
  return kept.join('\n');
}

/** `${NAME:-default}` with the small server's default. */
function withDefaults(
  /** @type {string} */ text,
  /** @type {Record<string, string>} */ values,
) {
  for (const [name, value] of Object.entries(values)) {
    text = swap(text, new RegExp(`\\$\\{${name}:-[^}]*\\}`, 'g'), `\${${name}:-${value}}`);
  }
  return text;
}

function compose(
  /** @type {string} */ source,
  /** @type {string} */ tag,
  /** @type {Record<string, string>} */ values,
) {
  let text = withDefaults(withoutBuild(read(source)), values);
  text = swap(text, '${IMAGE_NAMESPACE:-assettracker}', `\${IMAGE_NAMESPACE:-${REGISTRY}}`);
  text = swap(text, new RegExp(`\\$\\{${tag}:-[^}]*\\}`, 'g'), `\${${tag}:?the commit to run}`);
  // the version the api reports is the image's, not the commit of this file
  if (text.includes('${SOURCE_COMMIT')) text = swap(text, '${SOURCE_COMMIT:-unknown}', `\${${tag}}`);
  return HEADER(source) + text;
}

function env(/** @type {string} */ source, /** @type {Record<string, string>} */ values) {
  let text = read(source);
  for (const [name, value] of Object.entries(values)) {
    text = swap(text, new RegExp(`^${name}=.*$`, 'gm'), `${name}=${value}`);
  }
  return HEADER(source) + text;
}

const at = (/** @type {string} */ name) => fileURLToPath(new URL(name, import.meta.url));
const read = (/** @type {string} */ name) => readFileSync(at(name), 'utf8').replaceAll('\r\n', '\n');

const files = {
  'small-server.yml': compose('docker-compose.yml', 'IMAGE_TAG', APP),
  'small-server-database.yml': compose('database.yml', 'DB_IMAGE_TAG', DATABASE),
  'small-server.env.example': env('.env.example', {
    ...APP,
    SEARCH_NOINDEX: 'true',
    IMAGE_NAMESPACE: REGISTRY,
    IMAGE_TAG: '',
  }),
  'small-server-database.env.example': env('database.env.example', {
    ...DATABASE,
    IMAGE_NAMESPACE: REGISTRY,
    DB_IMAGE_TAG: '',
  }),
};

// What the whole file is for, checked on the result: nothing to build, and every image named exactly.
for (const [name, text] of Object.entries(files)) {
  if (!name.endsWith('.yml')) continue;
  const services = parse(text, { merge: true }).services;
  for (const [service, { build, image }] of Object.entries(services)) {
    if (build !== undefined) throw new Error(`${name}: ${service} would be built on the server`);
    if (!/@sha256:[0-9a-f]{64}$|:\$\{(DB_)?IMAGE_TAG:\?[^}]+\}$/.test(image)) {
      throw new Error(`${name}: ${service} has neither a digest nor a required tag: ${image}`);
    }
  }
}

const check = process.argv.includes('--check');
let stale = 0;
for (const [name, text] of Object.entries(files)) {
  let current = '';
  try {
    current = read(name);
  } catch {
    // not made yet
  }
  if (current === text) continue;
  if (check) {
    console.error(`deploy/coolify/${name} is stale: run node deploy/coolify/small-server.mjs`);
    stale += 1;
  } else {
    writeFileSync(at(name), text);
    console.log(`wrote deploy/coolify/${name}`);
  }
}
if (stale > 0) process.exit(1);
console.log('small-server files: up to date');
