import type { ArgumentsHost } from '@nestjs/common';
import { NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { afterEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../config/env.js';
import { runWithRequestContext } from '../context/request-context.js';
import { ProblemFilter } from '../platform/problem.filter.js';
import { problem } from '../platform/problem.js';
import {
  captureError,
  errorReportingEnabled,
  flushErrorReporting,
  initErrorReporting,
} from './error-reporting.js';

// A made-up DSN built at run time (gitleaks runs over the history).
const DSN = `https://${'ab12'.repeat(8)}@errors.example.test/3`;
const TENANT = '0192f3a4-5b6c-7d8e-9f01-23456789abcd';

function capture() {
  const bodies: string[] = [];
  initErrorReporting({
    dsn: DSN,
    environment: 'test',
    release: '0.8.5',
    role: 'api',
    fetch: (_url, init) => {
      bodies.push(init.body);
      return Promise.resolve({ ok: true });
    },
  });
  return {
    events: async () => {
      await flushErrorReporting();
      return bodies.map((b) => JSON.parse(b.split('\n')[2]!) as Record<string, unknown>);
    },
    raw: bodies,
  };
}

/** Runs the filter's `catch` the way Nest does for one Fastify request. */
function handle(exception: unknown) {
  let status = 0;
  const reply = {
    status(s: number) {
      status = s;
      return reply;
    },
    headers() {
      return reply;
    },
    send() {
      return reply;
    },
  };
  const request = {
    id: 'req-42',
    method: 'POST',
    url: '/v1/assets/123?token=abc&email=pat@example.com',
    routeOptions: { url: '/v1/assets/:id' },
    body: { name: 'Secret laptop of pat@example.com' },
    headers: { cookie: '__Host-at_session=abc', authorization: 'Bearer xyz' },
  };
  const host = {
    getType: () => 'http',
    switchToHttp: () => ({ getResponse: () => reply, getRequest: () => request }),
  } as unknown as ArgumentsHost;
  runWithRequestContext({ requestId: 'req-42', tenantId: TENANT }, () =>
    new ProblemFilter('https://errors.example/p/').catch(exception, host),
  );
  return status;
}

afterEach(() => {
  initErrorReporting({ environment: 'test', release: 'x', role: 'api' });
});

describe('error reporting of the api', () => {
  it('is off without SENTRY_DSN (and the config accepts an empty value)', () => {
    const config = loadConfig({
      APP_ROLE: 'migrate',
      MIGRATOR_DATABASE_URL: 'postgres://x@h/db',
      SENTRY_DSN: '',
    });
    expect(config.SENTRY_DSN).toBeUndefined();
    initErrorReporting({ dsn: config.SENTRY_DSN, environment: 'test', release: 'x', role: 'api' });
    expect(errorReportingEnabled()).toBe(false);
    expect(captureError(new Error('x'))).toBeNull();
  });

  it('reports an unexpected 500 with the request id, route pattern and tenant, and nothing of the request', async () => {
    const { events, raw } = capture();
    expect(handle(new Error('database exploded for pat@example.com'))).toBe(500);
    const [event] = await events();
    expect(event).toMatchObject({
      level: 'error',
      release: '0.8.5',
      environment: 'test',
      server_name: 'api',
      tags: {
        role: 'api',
        request_id: 'req-42',
        tenant_id: TENANT,
        method: 'POST',
        route: '/v1/assets/:id',
        status: '500',
      },
    });
    expect(event).not.toHaveProperty('request');
    expect(event).not.toHaveProperty('user');
    const body = raw.join('\n');
    for (const leak of [
      'pat@example.com',
      'Secret laptop',
      'token=abc',
      '__Host-at_session',
      'Bearer xyz',
      '/v1/assets/123',
    ]) {
      expect(body).not.toContain(leak);
    }
  });

  it('does not report 4xx answers or problems raised on purpose', async () => {
    const { events } = capture();
    expect(handle(problem.notFound())).toBe(404);
    expect(handle(new NotFoundException())).toBe(404);
    expect(handle(new ServiceUnavailableException())).toBe(503);
    expect(handle(Object.assign(new Error('bad json'), { statusCode: 400 }))).toBe(400);
    expect(await events()).toHaveLength(0);
  });
});
