#!/usr/bin/env node
// M2-OPS-01: prints the in-process performance results of the API (apps/api/test-results/*-perf.json,
// written by the vitest perf suites) as a Markdown table, and appends it to the GitHub job summary when
// GITHUB_STEP_SUMMARY is set. Dependency-free; a missing file is reported, not an error (the vitest step
// already failed the job if a suite did not run).
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2] ?? join('apps', 'api', 'test-results');
const read = (name) => {
  const file = join(dir, name);
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
};

const lines = ['### In-process budgets (apps/api/test/perf, PERF=1)', ''];
const registry = read('registry-perf.json');
if (registry) {
  lines.push(
    `Registry, custody, search and scoped access on ${registry.perTenant.toLocaleString('en')} assets x 2 tenants ` +
      `(budgets ms: ${Object.entries(registry.budgetsMs)
        .map(([k, v]) => `${k} ${v}`)
        .join(', ')}; ${registry.enforced ? 'enforced' : 'recorded only'})`,
    '',
    '| Measurement | p50 ms | p95 ms | p99 ms | max ms |',
    '| --- | ---: | ---: | ---: | ---: |',
    ...registry.stats.map((s) => `| ${s.name} | ${s.p50} | ${s.p95} | ${s.p99} | ${s.max} |`),
    '',
  );
} else lines.push('registry-perf.json: not written', '');
const labels = read('labels-perf.json');
if (labels) {
  lines.push(
    `Label PDF: ${labels.labels} labels, ${labels.runs.length} runs: p50 ${labels.p50} ms, p95 ${labels.p95} ms, max ${labels.max} ms (budget ${labels.budgetMs} ms, ${labels.enforced ? 'enforced' : 'recorded only'})`,
    '',
  );
} else lines.push('labels-perf.json: not written', '');
const imports = read('import-perf.json');
if (imports) {
  lines.push(
    `Import: ${Object.entries(imports)
      .map(([k, v]) => `${k} ${typeof v === 'number' ? v.toLocaleString('en') : JSON.stringify(v)}`)
      .join(', ')}`,
    '',
  );
} else lines.push('import-perf.json: not written', '');
const corpus = read('import-corpus-perf.json');
if (corpus) {
  lines.push(
    `Import, messy corpus file (M2-IMP-09): ${Object.entries(corpus)
      .map(([k, v]) => `${k} ${typeof v === 'number' ? v.toLocaleString('en') : JSON.stringify(v)}`)
      .join(', ')}`,
    '',
  );
} else lines.push('import-corpus-perf.json: not written', '');
const stocktake = read('stocktake-perf.json');
if (stocktake) {
  lines.push(
    `Stocktake (M3-STK-01): ${stocktake.assets.toLocaleString('en')} assets, ${stocktake.scans} scans: ${Object.entries(
      stocktake.results,
    )
      .map(([k, v]) => `${k} ${v}`)
      .join(', ')} (${stocktake.enforce ? 'enforced' : 'recorded only'})`,
    '',
  );
} else lines.push('stocktake-perf.json: not written', '');
// M5-QA-01 (AUDIT B.76): the M5 suites (reports, dashboard and overview, ED-72; licences, ED-66)
const reports = read('reports-perf.json');
if (reports) {
  lines.push(
    `Reports, dashboard and overview (M5-RPT, ED-72): ${reports.assets.toLocaleString('en')} assets x 2 tenants, ` +
      `${reports.samples} samples (budget 500 ms, ${reports.enforce ? 'enforced' : 'recorded only'})`,
    '',
    '| Measurement | p50 ms | p95 ms | max ms |',
    '| --- | ---: | ---: | ---: |',
    ...reports.results.map((s) => `| ${s.name} | ${s.p50} | ${s.p95} | ${s.max} |`),
    '',
  );
} else lines.push('reports-perf.json: not written', '');
const licenses = read('licenses-perf.json');
if (licenses) {
  lines.push(
    `Licences (M5-LIC, ED-66): ${licenses.licenses.toLocaleString('en')} licences, ${licenses.seats.toLocaleString('en')} seats: ${Object.entries(
      licenses.results,
    )
      .map(([k, v]) => `${k} ${v}`)
      .join(', ')} (${licenses.enforce ? 'enforced' : 'recorded only'})`,
    '',
  );
} else lines.push('licenses-perf.json: not written', '');

const text = `${lines.join('\n')}\n`;
process.stdout.write(text);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
