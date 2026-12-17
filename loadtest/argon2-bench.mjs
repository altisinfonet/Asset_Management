// CPU cost of one argon2id password check with the api's parameters (m=19 MiB, t=2, p=1; config ARGON2_*), and the
// checks a second one process manages at 1..16 at once (M6-MON-04, threat model T-AUTH-10). Runs in the api image,
// on as many CPUs as you give the container:
//
//   docker run --rm --cpuset-cpus 0-3 -v "$PWD/loadtest:/lt:ro" --entrypoint node atload-api:local /lt/argon2-bench.mjs
//
// The password is made up per run; nothing is stored.
import { randomBytes } from 'node:crypto';
import { hash, verify } from '/app/node_modules/@node-rs/argon2/index.js';

const opts = { algorithm: 2, memoryCost: 19_456, timeCost: 2, parallelism: 1 };
const password = randomBytes(12).toString('base64url');
const h = await hash(password, opts);
for (let i = 0; i < 5; i++) await verify(h, password);

const cpuMs = (c) => (c.user + c.system) / 1000;
const N = 100;
let c0 = process.cpuUsage();
let t0 = performance.now();
for (let i = 0; i < N; i++) await verify(h, password);
let t = performance.now() - t0;
console.log(
  `serial: ${(t / N).toFixed(1)} ms wall, ${(cpuMs(process.cpuUsage(c0)) / N).toFixed(1)} ms CPU per check`,
);
for (const conc of [2, 4, 8, 16]) {
  c0 = process.cpuUsage();
  t0 = performance.now();
  const each = 25;
  await Promise.all(
    Array.from({ length: conc }, async () => {
      for (let i = 0; i < each; i++) await verify(h, password);
    }),
  );
  t = performance.now() - t0;
  const n = conc * each;
  console.log(
    `${conc} at once: ${(n / (t / 1000)).toFixed(1)} checks/s, ${(t / n).toFixed(1)} ms wall per check, ` +
      `${(cpuMs(process.cpuUsage(c0)) / n).toFixed(1)} ms CPU per check (libuv threads: ${process.env.UV_THREADPOOL_SIZE ?? 4})`,
  );
}
