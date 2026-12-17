// Prints one line about the api process from its internal /metrics (ops port, never published): the tenant pool
// (connections open, idle, requests waiting for one) and the event loop delay p99 in ms. Piped into the api container
// by loadtest/run.sh's sampler: `docker exec -i atload-api-1 node --input-type=module - < loadtest/api-metrics.mjs`.
const t = await fetch('http://127.0.0.1:9464/metrics').then((r) => r.text());
const g = (re) => (t.match(re) ?? [])[1] ?? '?';
const lag = Number(g(/nodejs_eventloop_lag_p99_seconds\{[^}]*\} (\S+)/));
process.stdout.write(
  [
    `pool_total=${g(/db_pool_connections\{state="total"[^}]*\} (\S+)/)}`,
    `pool_idle=${g(/db_pool_connections\{state="idle"[^}]*\} (\S+)/)}`,
    `pool_waiting=${g(/db_pool_connections\{state="waiting"[^}]*\} (\S+)/)}`,
    `lag_p99_ms=${Number.isFinite(lag) ? Math.round(lag * 1000) : '?'}`,
  ].join(' '),
);
