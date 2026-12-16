#!/usr/bin/env node
// Downloads DB-IP's free "IP to Country Lite" database (0.8.3, the location evidence of a payment; ED-88 amendment):
// the month's CSV (gzip), checked before it replaces the file the API reads (`IP_COUNTRY_DB`).
//
//   node scripts/ops/ip-country-update.mjs [target]      (default: ./data/dbip-country-lite.csv.gz)
//
// Licence: Creative Commons Attribution 4.0 International (https://db-ip.com/db/download/ip-to-country-lite). The
// attribution "IP Geolocation by DB-IP" (https://db-ip.com) is in the README's third-party notices. DB-IP publishes a
// new file at the start of each month; run this monthly (a cron job or the release checklist) and restart the API (it
// loads the file once when it starts). No licence key and no account are needed; nothing else is sent anywhere.
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';

const target = resolve(process.argv[2] ?? 'data/dbip-country-lite.csv.gz');
const month = (d) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
const now = new Date();
const previous = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));

let body = null;
let used = null;
for (const m of [month(now), month(previous)]) {
  const url = `https://download.db-ip.com/free/dbip-country-lite-${m}.csv.gz`;
  const res = await fetch(url);
  if (res.ok) {
    body = Buffer.from(await res.arrayBuffer());
    used = url;
    break;
  }
  console.log(`${url}: ${res.status} (not published yet?)`);
}
if (!body) {
  console.error('No DB-IP Lite file could be downloaded: the API keeps the file it has.');
  process.exit(1);
}

// a broken download never replaces a good file: every line must be `first,last,CC`, and there must be many
const text = gunzipSync(body).toString('utf8');
const lines = text.split('\n').filter((l) => l.trim() !== '');
const bad = lines.filter((l) => !/^[0-9a-fA-F:.]+,[0-9a-fA-F:.]+,[A-Z]{2}$/.test(l.trim()));
if (lines.length < 100_000 || bad.length > 0) {
  console.error(
    `${used}: unexpected content (${lines.length} lines, ${bad.length} malformed): not installed.`,
  );
  process.exit(1);
}
mkdirSync(dirname(target), { recursive: true });
writeFileSync(`${target}.tmp`, body);
renameSync(`${target}.tmp`, target);
console.log(
  `${used}: ${lines.length} ranges written to ${target}. Set IP_COUNTRY_DB=${target} and restart the API.`,
);
