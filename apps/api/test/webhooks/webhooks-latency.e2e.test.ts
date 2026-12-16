import 'reflect-metadata';
import { createServer, type Server } from 'node:http';
import pino from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dbEnabled } from '../auth/support.js';
import { jobsSchema, mode, sleep } from '../support/db.js';
import { loadConfig } from '../../src/config/env.js';
import { ControlPlaneService } from '../../src/control-plane/index.js';
import { JobHandlerRegistry, JobWorker, JobsRuntime } from '../../src/jobs/index.js';
import { OutboxRelay, OutboxSubscribers } from '../../src/outbox/index.js';
import { TenancyService } from '../../src/tenancy/index.js';
import { WEBHOOK_DELIVER_JOB, WebhookDispatcher } from '../../src/webhooks/index.js';
import {
  type App,
  type TenantFixture,
  basics,
  createTenant,
  newAsset,
  newTenancy,
  startRegistryApp,
} from '../lifecycle/support.js';
import { env } from '../support/db.js';

const silent = pino({ level: 'silent' });
const EVENTS = 20;

/**
 * M5-HOOK-02 (ED-74): "first attempt within 30 s of the commit, p95". Production wiring: the outbox relay polls at
 * its default interval (OUTBOX_RELAY_INTERVAL_MS, 2 s), the delivery job goes through pg-boss and a worker polling
 * every second (JOBS_POLL_SECONDS). Measured from the API answer (the commit) to the receiver's arrival.
 */
describe.skipIf(!dbEnabled)(`webhook first-attempt latency (${mode})`, { timeout: 180_000 }, () => {
  const tenancy = newTenancy();
  let app: App;
  let t: TenantFixture;
  let receiver: Server;
  let relay: OutboxRelay;
  let worker: JobWorker;
  let runtime: JobsRuntime;
  const arrived = new Map<string, number>();

  beforeAll(async () => {
    receiver = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (body.data?.id) arrived.set(body.data.id, Date.now());
        res.end('ok');
      });
    });
    await new Promise<void>((r) => receiver.listen(0, '127.0.0.1', r));
    const port = (receiver.address() as { port: number }).port;
    ({ app } = await startRegistryApp({ OUTBOUND_PRIVATE_ALLOWLIST: `127.0.0.1:${port}` }));
    t = await createTenant(app, tenancy, 'hooklat');
    const hook = await t.admin.post('/v1/webhooks', {
      url: `http://127.0.0.1:${port}/in`,
      events: ['asset.created'],
    });
    expect(hook.status, hook.raw).toBe(201);

    // the real queue: the dispatcher queues on pg-boss, a worker runs `webhook.deliver` only
    const config = loadConfig({
      NODE_ENV: 'test',
      DATABASE_URL: env.databaseUrl,
      IDENTITY_DATABASE_URL: env.identityUrl,
      LOG_LEVEL: 'silent',
      JOBS_POOL_MAX: '4',
      JOBS_SCHEMA: jobsSchema,
    });
    runtime = new JobsRuntime(config);
    const dispatcher = app.get(WebhookDispatcher, { strict: false });
    (dispatcher as unknown as { deps: { jobs: unknown } }).deps.jobs = runtime.queue;
    const registry = new JobHandlerRegistry();
    registry.registerTenantSteps(WEBHOOK_DELIVER_JOB, (payload, ctx) =>
      dispatcher.deliver(payload, ctx).then(() => undefined),
    );
    const runtimeTenancy = app.get(TenancyService, { strict: false });
    worker = new JobWorker(
      {
        boss: await runtime.get(),
        tenancy: runtimeTenancy,
        controlPlane: app.get(ControlPlaneService, { strict: false }),
        registry,
        logger: silent,
      },
      {
        runner: 'worker',
        pollingIntervalSeconds: config.JOBS_POLL_SECONDS,
        localConcurrency: 4,
        tenantConcurrency: 2,
      },
    );
    await worker.start();
    relay = new OutboxRelay({
      tenancy: runtimeTenancy,
      tenants: async () => [{ tenantId: t.tenantId }],
      subscribers: app.get(OutboxSubscribers, { strict: false }),
      logger: silent,
    });
    relay.start(config.OUTBOX_RELAY_INTERVAL_MS);
  });
  afterAll(async () => {
    await relay?.stop();
    await worker?.stop(10_000);
    await runtime?.onApplicationShutdown();
    await app.close();
    await tenancy.onModuleDestroy();
    await new Promise<void>((r) => receiver.close(() => r()));
  });

  it(`p95 of ${EVENTS} first attempts is under 30 s after the commit`, async () => {
    const b = await basics(t);
    const committed = new Map<string, number>();
    for (let i = 0; i < EVENTS; i++) {
      const asset = await newAsset(t.admin, b.categoryId);
      committed.set(asset.id, Date.now());
      await sleep(150);
    }
    const deadline = Date.now() + 60_000;
    while (arrived.size < EVENTS && Date.now() < deadline) await sleep(200);
    expect(arrived.size).toBe(EVENTS);
    const latencies = [...committed].map(([id, at]) => arrived.get(id)! - at).sort((x, y) => x - y);
    const p95 = latencies[Math.ceil(0.95 * latencies.length) - 1]!;
    console.log(
      `webhook first attempt after commit (${mode}): p50 ${latencies[Math.floor(latencies.length / 2)]} ms, p95 ${p95} ms, max ${latencies.at(-1)} ms`,
    );
    expect(p95).toBeLessThan(30_000);
  });
});
