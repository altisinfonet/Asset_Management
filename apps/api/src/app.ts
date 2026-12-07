import type { ModuleMetadata } from '@nestjs/common';
import type { FastifyInstance } from 'fastify';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Logger } from 'nestjs-pino';
import { AppModule, type AppModuleOptions } from './app.module.js';
import type { AppConfig } from './config/env.js';
import { toFastifyTrustProxy } from './config/trust-proxy.js';
import { registerHttpObservability } from './observability/index.js';
import { registerAppVersionCheck, REQUEST_ID_HEADER, resolveRequestId } from './platform/index.js';

/** Routes served outside the `/v1` prefix: orchestrator probes (liveness, readiness). */
export const UNVERSIONED_ROUTES = ['healthz', 'readyz'];

/**
 * Baseline headers of every API answer that does not set its own (AT-008, after SR-09's `no-store` and
 * `nosniff`): JSON and CSV need no sub-resources, so the policy forbids everything, framing included.
 * The web app's own set lives in `apps/web/scripts/lib/security-headers.mjs` (SR-11).
 */
export const API_SECURITY_HEADERS: Readonly<Record<string, string>> = Object.freeze({
  'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
});

/**
 * Raw upload bodies (M2-FILE-01, local storage driver): `PUT /v1/files/<token>` carries the file
 * bytes under its own content type (image/png, application/pdf, ...). Fastify rejects a content type
 * with no parser, so a catch-all parser hands the request STREAM through, but ONLY for that path;
 * every other route keeps answering 415 for anything but JSON. The stream is never buffered here:
 * the handler counts the bytes against the size the signed token promised.
 */
function registerFileBodyParser(fastify: FastifyInstance): void {
  fastify.addContentTypeParser('*', (request, payload, done) => {
    if (
      request.method === 'PUT' &&
      /^\/v1\/files\/[A-Za-z0-9_.-]+$/.test(request.url.split('?')[0]!)
    ) {
      done(null, payload);
      return;
    }
    done(
      Object.assign(
        new Error(`Unsupported Media Type: ${String(request.headers['content-type'])}`),
        {
          code: 'FST_ERR_CTP_INVALID_MEDIA_TYPE',
          statusCode: 415,
        },
      ),
    );
  });
}

/** Builds (but does not listen) the HTTP app; shared by main.ts and the e2e tests. */
export async function createApiApp(
  config: AppConfig,
  extraImports: ModuleMetadata['imports'] = [],
  moduleOptions: AppModuleOptions = {},
): Promise<NestFastifyApplication> {
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule.register(config, extraImports, moduleOptions),
    new FastifyAdapter({
      // Local-storage file links carry a signed token in the path (up to ~500 characters).
      maxParamLength: 1024,
      trustProxy: toFastifyTrustProxy(config.TRUST_PROXY),
      // Request id: reuse a safe incoming X-Request-Id (ALB/CloudFront trace id, client UUID),
      // otherwise mint a UUID. Fastify's own header handling is off: it would echo any string.
      requestIdHeader: false,
      genReqId: (req: { headers: Record<string, string | string[] | undefined> }) =>
        resolveRequestId(req.headers[REQUEST_ID_HEADER]),
    }),
    { bufferLogs: true },
  );
  app.useLogger(app.get(Logger));
  app.setGlobalPrefix('v1', { exclude: UNVERSIONED_ROUTES });

  const fastify = app.getHttpAdapter().getInstance();
  // The request id (and client ip, user agent) follow the request everywhere: logs, problem
  // documents, `app.request_id`, audit rows; plus RED metrics and a trace span per request.
  registerHttpObservability(fastify);
  registerFileBodyParser(fastify);
  // The minimum mobile app version (ED-56): announced on every app request, older apps refused.
  registerAppVersionCheck(fastify, {
    min: config.MOBILE_MIN_APP_VERSION,
    latest: config.MOBILE_LATEST_APP_VERSION,
    problemTypeBase: config.PROBLEM_TYPE_BASE,
  });
  fastify.addHook('onSend', async (request, reply) => {
    reply.header(REQUEST_ID_HEADER, request.id);
    // SR-09 (ED-65): tenant data is never kept by a browser cache or a shared proxy unless a route says
    // otherwise (the contract document is public), and no answer is content-sniffed.
    if (!reply.hasHeader('cache-control')) reply.header('cache-control', 'no-store');
    if (!reply.hasHeader('x-content-type-options'))
      reply.header('x-content-type-options', 'nosniff');
    // AT-008 (bug report 2026-12-04): the API answers data, never a page, so nothing it sends may load
    // anything, be framed or leak its URL in a Referer (a file download sets its own stricter set first).
    // HSTS stays with the TLS edge (ADR 0002): a LAN install on plain HTTP must not pin it.
    for (const [name, value] of Object.entries(API_SECURITY_HEADERS)) {
      if (!reply.hasHeader(name)) reply.header(name, value);
    }
  });
  app.enableShutdownHooks();
  return app;
}
