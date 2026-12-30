import 'reflect-metadata';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { healthResponseSchema, versionResponseSchema } from '@assettracker/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApiApp } from '../src/app.js';
import { TestPortsModule } from './support/test-ports.js';
import { loadConfig } from '../src/config/env.js';
import { env } from './support/db.js';

/**
 * Real database required: set DATABASE_URL (runtime role, ideally through PgBouncer in
 * transaction mode). In CI this points at the pgbouncer service container.
 */
const databaseUrl = process.env.DATABASE_URL;

async function start(url: string): Promise<NestFastifyApplication> {
  const app = await createApiApp(
    loadConfig({
      NODE_ENV: 'test',
      DATABASE_URL: url,
      IDENTITY_DATABASE_URL: env.identityUrl!,
      LOG_LEVEL: 'silent',
      GIT_SHA: 'e2e',
    }),
    // The auth module is on: the probes must stay reachable without a credential.
    [TestPortsModule],
  );
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return app;
}

describe.skipIf(!databaseUrl)('GET /v1/health (real database)', () => {
  let app: NestFastifyApplication;
  // AUDIT B.165: an option Fastify 6 removes (FSTDEP022, `maxParamLength` outside `routerOptions`)
  const deprecations: string[] = [];
  const collect = (warning: Error & { code?: string }) => {
    if (warning.code?.startsWith('FSTDEP')) deprecations.push(warning.code);
  };
  beforeAll(async () => {
    process.on('warning', collect);
    app = await start(databaseUrl!);
  });
  afterAll(async () => {
    process.off('warning', collect);
    await app.close();
  });

  it('starts without a Fastify deprecation warning', async () => {
    await new Promise((resolve) => setImmediate(resolve));
    expect(deprecations).toEqual([]);
  });

  it('keeps long path parameters (signed file links)', async () => {
    const res = await app.inject({ method: 'GET', url: `/v1/files/${'a'.repeat(500)}` });
    // reaches the route, which refuses the token; a parameter too long for the router is "not found"
    expect(res.statusCode).not.toBe(404);
  });

  it('reports ok with the database check passing', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1/health' });
    expect(res.statusCode).toBe(200);
    const body = healthResponseSchema.parse(res.json());
    expect(body.status).toBe('ok');
    expect(body.checks.db.status).toBe('ok');
  });

  it('serves /v1/version', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1/version' });
    expect(res.statusCode).toBe(200);
    expect(versionResponseSchema.parse(res.json())).toMatchObject({
      name: 'axemtra-api',
      commit: 'e2e',
      role: 'api',
    });
  });

  it('echoes a request id header', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/v1/version',
      headers: { 'x-request-id': 'req-123' },
    });
    expect(res.headers['x-request-id']).toBe('req-123');
  });
});

describe('GET /v1/health (database unreachable)', () => {
  let app: NestFastifyApplication;
  beforeAll(async () => {
    // Port 1 refuses connections immediately.
    app = await start('postgres://app:dev@127.0.0.1:1/app');
  });
  afterAll(async () => {
    await app.close();
  });

  it('answers 503 with a degraded body instead of crashing', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1/health' });
    expect(res.statusCode).toBe(503);
    const body = healthResponseSchema.parse(res.json());
    expect(body.status).toBe('degraded');
    expect(body.checks.db.status).toBe('error');
  });

  it('still serves /v1/version', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1/version' });
    expect(res.statusCode).toBe(200);
  });
});
