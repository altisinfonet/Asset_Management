#!/usr/bin/env node
// Turns the raw results of loadtest/run.sh (loadtest/results/raw/*.json and *.samples.csv) into Markdown tables
// (M6-MON-04). Dependency-free.
//
//   node loadtest/summarize.mjs                    # every run, to stdout
//   node loadtest/summarize.mjs mix-100rps         # one run
//   node loadtest/summarize.mjs --out loadtest/results/summary.md
import { readdirSync, readFileSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const RAW = 'loadtest/results/raw';
const args = process.argv.slice(2);
const outIdx = args.indexOf('--out');
const out = outIdx >= 0 ? args.splice(outIdx, 2)[1] : null;
const only = new Set(args);

const runs = readdirSync(RAW)
  .filter((f) => f.endsWith('.json'))
  .map((f) => f.replace(/\.json$/, ''))
  .filter((n) => only.size === 0 || only.has(n))
  .sort((a, b) => (num(a) ?? 0) - (num(b) ?? 0) || a.localeCompare(b));

function num(name) {
  const m = name.match(/(\d+)(rps|ps)/);
  return m ? Number(m[1]) : null;
}

/** CPU % (of one core) and memory per container, PgBouncer waiting clients and Postgres connections. */
function resources(name) {
  const file = join(RAW, `${name}.samples.csv`);
  if (!existsSync(file)) return null;
  const lines = readFileSync(file, 'utf8').trim().split('\n').slice(1);
  const cpu = {};
  const mem = {};
  let waiting = 0;
  let maxwait = 0;
  let pgActive = 0;
  let pgTotal = 0;
  let poolWaiting = 0;
  let poolInUse = 0;
  let lag = 0;
  let hasApi = false;
  for (const line of lines) {
    const m = line.match(/^(\d+),"([^"]*)","([^"]*)",(\d+),(\d+)(?:,"([^"]*)")?/);
    if (!m) continue;
    for (const part of m[2].split(';').filter(Boolean)) {
      const [, c, p, used] = part.match(/^[^-]+-(\w+)-\d+=([\d.]+)%\/([\d.]+\w+)/) ?? [];
      if (!c) continue;
      (cpu[c] ??= []).push(Number(p));
      const mib = used.endsWith('GiB') ? parseFloat(used) * 1024 : parseFloat(used);
      mem[c] = Math.max(mem[c] ?? 0, mib);
    }
    for (const pool of m[3].split(';').filter(Boolean)) {
      const w = Number(pool.match(/cl_waiting=(\d+)/)?.[1] ?? 0);
      const mw = Number(pool.match(/maxwait=(\d+)/)?.[1] ?? 0);
      waiting = Math.max(waiting, w);
      maxwait = Math.max(maxwait, mw);
    }
    pgActive = Math.max(pgActive, Number(m[4]));
    pgTotal = Math.max(pgTotal, Number(m[5]));
    const a = m[6] ?? '';
    if (a.includes('pool_total=')) hasApi = true;
    const v = (k) => Number(a.match(new RegExp(`${k}=(\\d+)`))?.[1] ?? 0);
    poolWaiting = Math.max(poolWaiting, v('pool_waiting'));
    poolInUse = Math.max(poolInUse, v('pool_total') - v('pool_idle'));
    lag = Math.max(lag, v('lag_p99_ms'));
  }
  const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
  // the first and last samples are the ramp in and out
  const steady = (a) => (a.length > 4 ? a.slice(1, -1) : a);
  const cpuAvg = Object.fromEntries(
    Object.entries(cpu).map(([k, v]) => [k, Math.round(avg(steady(v)))]),
  );
  const cpuMax = Object.fromEntries(
    Object.entries(cpu).map(([k, v]) => [k, Math.round(Math.max(...v))]),
  );
  const total = Object.values(cpuAvg).reduce((x, y) => x + y, 0);
  return {
    cpuAvg,
    cpuMax,
    total,
    mem,
    waiting,
    maxwait,
    pgActive,
    pgTotal,
    poolWaiting,
    poolInUse,
    lag,
    hasApi,
    samples: lines.length,
  };
}

const md = [];
for (const name of runs) {
  const j = JSON.parse(readFileSync(join(RAW, `${name}.json`), 'utf8'));
  const r = resources(name);
  md.push(`### ${name}`, '');
  const t = j.total ?? {};
  md.push(
    `Total: ${t.requests} requests, ${t.rps} req/s achieved, p95 ${t.p95} ms, errors ${t.errorRate}%, ` +
      `dropped iterations ${t.droppedIterations}` +
      (j.custody409 !== undefined ? `; check-out conflicts ${j.custody409}` : '') +
      (j.exportsQueued !== undefined
        ? `; exports queued ${j.exportsQueued}, refused by the quota ${j.exports429}` +
          (j.exportSecondsToReady
            ? `, ready after p50 ${round(j.exportSecondsToReady.p50)} s / max ${round(j.exportSecondsToReady.max)} s`
            : '')
        : '') +
      (j.loginStatuses ? `; sign-ins ${JSON.stringify(j.loginStatuses)}` : '') +
      (j.attackRate
        ? `; wrong passwords ${JSON.stringify(j.attackStatuses)} from ${j.attackIps} address(es)`
        : ''),
    '',
  );
  md.push(
    '| Request | n | p50 ms | p95 ms | p99 ms | max ms | errors % |',
    '|---|---|---|---|---|---|---|',
  );
  for (const [k, v] of Object.entries(j.rows ?? {})) {
    md.push(
      `| ${k} | ${v.requests} | ${v.p50} | ${v.p95} | ${v.p99} | ${v.max} | ${v.errorRate} |`,
    );
  }
  md.push('');
  if (r) {
    const cpu = Object.keys(r.cpuAvg)
      .map((k) => `${k} ${r.cpuAvg[k]}% (max ${r.cpuMax[k]}%)`)
      .join(', ');
    const mem = Object.entries(r.mem)
      .map(([k, v]) => `${k} ${Math.round(v)} MiB`)
      .join(', ');
    md.push(
      `CPU (100% = one core; the server has 4): ${cpu}; sum of averages ${r.total}% of 400%.`,
      `Peak memory: ${mem}.`,
      `PgBouncer: at most ${r.waiting} clients waiting for a server connection (longest wait ${r.maxwait} s); ` +
        `Postgres: at most ${r.pgActive} active of ${r.pgTotal} connections. ` +
        (r.hasApi
          ? `api: at most ${r.poolInUse} of its tenant pool in use and ${r.poolWaiting} requests waiting for one; event loop delay p99 up to ${r.lag} ms. `
          : '') +
        `${r.samples} samples.`,
      '',
    );
  }
}
function round(v) {
  return Math.round(v * 10) / 10;
}
const text = md.join('\n');
if (out) writeFileSync(out, text + '\n');
else console.log(text);
