import { parse as parseForm } from 'node:querystring';
import { Readable } from 'node:stream';
import type { ModuleMetadata } from '@nestjs/common';
import type { FastifyInstance } from 'fastify';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Logger } from 'nestjs-pino';
import { AppModule, type AppModuleOptions } from './app.module.js';
import { clientInfo, SupportSessionService } from './auth/index.js';
import { WEBHOOK_PATH_PATTERN } from './billing/razorpay-webhook.controller.js';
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
  // AUDIT B.119 (M6-SEC-03): no other site may embed an API answer as an image, script or the like (a CORS `fetch`,
  // such as the website's live prices, is not affected), and no Flash/PDF cross-domain policy applies.
  'cross-origin-resource-policy': 'same-origin',
  'x-permitted-cross-domain-policies': 'none',
});

/**
 * Raw upload bodies (M2-FILE-01, local storage driver): `PUT /v1/files/<token>` carries the file
 * bytes under its own content type (image/png, application/pdf, ...). Fastify rejects a content type
 * with no parser, so a catch-all parser hands the request STREAM through, but ONLY for that path;
 * every other route keeps answering 415 for anything but JSON (and the payment URLs' forms, below).
 * The stream is never buffered here: the handler counts the bytes against the size the signed token promised.
 */
function registerFileBodyParser(fastify: FastifyInstance): void {
  // Fastify's own `text/plain` parser is taken out: a browser sends that type across sites without a preflight.
  fastify.removeContentTypeParser('text/plain');
  fastify.addContentTypeParser('*', (request, payload, done) => {
    if (
      request.method === 'PUT' &&
      /^\/v1\/files\/[A-Za-z0-9_.-]+$/.test(request.url.split('?')[0]!)
    ) {
      done(null, payload);
      return;
    }
    done(unsupportedMediaType(request.headers['content-type']));
  });
}

function unsupportedMediaType(contentType: string | undefined): Error {
  return Object.assign(new Error(`Unsupported Media Type: ${String(contentType)}`), {
    code: 'FST_ERR_CTP_INVALID_MEDIA_TYPE',
    statusCode: 415,
  });
}

/** The only routes that read an HTML form: a payment provider's browser return and its notices (PayU). */
const FORM_BODY_ROUTES: ReadonlySet<string> = new Set([
  '/v1/billing/checkout-return/:checkoutId',
  '/v1/billing/webhooks/:providerId',
]);

/**
 * AUDIT B.160: a browser sends a form to another site without a preflight, so a form accepted on the sign-in routes
 * lets any page sign its visitor in to the page owner's account (login CSRF). Nest registers a form parser for every
 * route unless one is registered through `useBodyParser`, so this one takes its place (it must be called before the
 * app is initialised) and answers 415 everywhere but `FORM_BODY_ROUTES`.
 */
function registerFormBodyParser(app: NestFastifyApplication): void {
  app.useBodyParser('application/x-www-form-urlencoded', {}, (request, body, done) => {
    if (!FORM_BODY_ROUTES.has(request.routeOptions.url ?? '')) {
      done(unsupportedMediaType(request.headers['content-type']), undefined);
      return;
    }
    const fields = parseForm(body.toString('utf8'));
    delete fields['__proto__'];
    done(null, fields);
  });
}

/** The largest webhook body kept raw (the providers' events are a few KB). */
const WEBHOOK_MAX_BYTES = 256 * 1024;

/**
 * The payment providers' webhooks (ED-79, ED-85) are signed over their exact bytes, so the raw body of THOSE paths is read once before parsing
 * and kept next to the parsed one (`request.rawBody`); the same bytes then go to the normal JSON parser (its limits
 * and prototype-poisoning checks unchanged). No other route keeps a copy.
 */
function registerRawWebhookBody(fastify: FastifyInstance): void {
  fastify.addHook('preParsing', async (request, _reply, payload) => {
    if (request.method !== 'POST' || !WEBHOOK_PATH_PATTERN.test(request.url.split('?')[0] ?? '')) {
      return payload;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of payload) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string);
      size += buf.length;
      if (size > WEBHOOK_MAX_BYTES) {
        throw Object.assign(new Error('Request body is too large'), {
          code: 'FST_ERR_CTP_BODY_TOO_LARGE',
          statusCode: 413,
        });
      }
      chunks.push(buf);
    }
    const raw = Buffer.concat(chunks);
    (request as typeof request & { rawBody?: string }).rawBody = raw.toString('utf8');
    const replay = Readable.from([raw]) as Readable & { receivedEncodedLength?: number };
    replay.receivedEncodedLength = raw.length;
    return replay;
  });
}

/**
 * M6-TOPS-04 (ED-82): every request of a support session is audited, a refused one too (the auth guard sets
 * `request.support` as soon as the session is authenticated, before it checks the session's limits): the
 * organisation's audit log (`support.request`, as the operator, marked support) and the operator audit log. Written
 * before the answer leaves (`onSend`), so a support request is never answered without its audit entry being
 * attempted; a failure to write is logged, never turned into another answer.
 */
function registerSupportRequestAudit(
  fastify: FastifyInstance,
  resolve: () => SupportSessionService | null,
): void {
  fastify.addHook('onSend', async (request, reply, payload) => {
    const support = request.support;
    if (!support) return payload;
    const service = resolve();
    if (!service) return payload;
    let refused: string | null = null;
    if (reply.statusCode >= 400 && typeof payload === 'string') {
      try {
        const body = JSON.parse(payload) as { code?: unknown };
        if (typeof body.code === 'string') refused = body.code;
      } catch {
        refused = null;
      }
    }
    await service.recordRequest(
      support,
      {
        method: request.method,
        path: request.url.split('?')[0]!,
        status: reply.statusCode,
        refused,
      },
      clientInfo(request),
    );
    return payload;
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
      routerOptions: { maxParamLength: 1024 },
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
  registerFormBodyParser(app);
  registerRawWebhookBody(fastify);
  registerSupportRequestAudit(fastify, () => {
    try {
      return app.get(SupportSessionService, { strict: false });
    } catch {
      return null; // e2e fixtures without the auth module
    }
  });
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
