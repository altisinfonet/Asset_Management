import type { Params } from 'nestjs-pino';
import pino, { type Logger, type LoggerOptions } from 'pino';
import type { AppConfig } from '../config/env.js';
import { currentRequestContext } from '../context/request-context.js';
import { currentTenantContext } from '../tenancy/index.js';
import { maskSecretPath } from './secret-paths.js';

/**
 * Field names whose VALUE is never logged, at the top level and up to three levels deep
 * (`body.password`, `req.body.user.password`...). Pino replaces the value with `[REDACTED]` before
 * serialisation, so nothing downstream (stdout, a log shipper) ever sees it. `redaction.test.ts`
 * proves it for every name in this list.
 */
export const REDACTED_LOG_FIELDS = [
  'password',
  'newPassword',
  'currentPassword',
  'passwordHash',
  'token',
  'accessToken',
  'refreshToken',
  'idToken',
  'sessionToken',
  'resetToken',
  'inviteToken',
  'secret',
  'clientSecret',
  'apiKey',
  'api_key',
  'privateKey',
  'masterKey',
  'dataKey',
  'totp',
  'totpSecret',
  'totpCode',
  'otp',
  'recoveryCode',
  'recoveryCodes',
  'authorization',
  'cookie',
  'smtpUrl',
  'databaseUrl',
  // ED-79: Razorpay's key secret, webhook secret and the Checkout's payment signature
  'keySecret',
  'key_secret',
  'webhookSecret',
  'razorpay_signature',
] as const;

const NESTING = ['', '*.', '*.*.', '*.*.*.'];

export const redact: string[] = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-api-key"]',
  'req.headers["x-razorpay-signature"]',
  // AUDIT B.160: the CSRF token and the other payment providers' signatures
  'req.headers["x-csrf-token"]',
  'req.headers["stripe-signature"]',
  'req.headers["paddle-signature"]',
  'req.headers["x-webhook-signature"]',
  'req.headers["x-webhook-timestamp"]',
  'res.headers["set-cookie"]',
  ...NESTING.flatMap((prefix) => REDACTED_LOG_FIELDS.map((field) => `${prefix}${field}`)),
];

/**
 * Correlation fields added to EVERY log line from ambient state: the request context (set per HTTP
 * request and per job) and the tenant transaction. Absent values are omitted, not null.
 */
export function correlationFields(): Record<string, string> {
  const ctx = currentRequestContext();
  const tenantTx = currentTenantContext();
  const out: Record<string, string> = {};
  const requestId = ctx?.requestId ?? tenantTx?.requestId;
  const tenantId = ctx?.tenantId ?? tenantTx?.tenantId;
  const actorId = ctx?.actorId ?? tenantTx?.actorId;
  if (requestId) out.request_id = requestId;
  if (tenantId) out.tenant_id = tenantId;
  if (actorId) out.actor_id = actorId;
  if (ctx?.appVersion) out.app_version = ctx.appVersion;
  return out;
}

function baseOptions(config: AppConfig): LoggerOptions {
  return {
    level: config.LOG_LEVEL,
    base: { service: 'assettracker-api', role: config.APP_ROLE, commit: config.GIT_SHA },
    redact: { paths: redact, censor: '[REDACTED]' },
    timestamp: pino.stdTimeFunctions.isoTime,
    mixin: correlationFields,
  };
}

/** Standalone structured-JSON logger for non-HTTP roles (worker, scheduler, migrate). */
export function createLogger(config: AppConfig, destination?: pino.DestinationStream): Logger {
  return pino(baseOptions(config), destination);
}

export { maskSecretPath };

/**
 * A `Referer` without its query and fragment: the page that sent the request stays readable, a secret in its
 * address (`?token=` of a mailed link, whatever a page puts there) never reaches a log line. The pages of mailed
 * links send no Referer at all (`referrer: 'no-referrer'`); this covers any page and any older client.
 */
export function maskReferer(referer: string): string {
  const cut = referer.search(/[?#]/);
  return cut === -1 ? referer : `${referer.slice(0, cut)}?[REDACTED]`;
}

/**
 * pino-http request serializer: the standard one, with the secret path segments and route params masked and the
 * Referer's query and fragment left out.
 */
function serializeRequest(req: Record<string, unknown>): Record<string, unknown> {
  let out = req;
  const headers = req.headers as Record<string, unknown> | undefined;
  if (headers && typeof headers.referer === 'string') {
    const referer = maskReferer(headers.referer);
    if (referer !== headers.referer) out = { ...out, headers: { ...headers, referer } };
  }
  const url = typeof req.url === 'string' ? maskSecretPath(req.url) : req.url;
  if (url === req.url) return out;
  const params =
    req.params && typeof req.params === 'object'
      ? { ...(req.params as Record<string, unknown>), token: '[REDACTED]' }
      : req.params;
  return { ...out, url, params };
}

/** nestjs-pino options: JSON logs, request id propagation, quiet health probes. */
export function pinoHttpParams(config: AppConfig): Params {
  return {
    pinoHttp: {
      ...baseOptions(config),
      // Request ids come from Fastify (see createApiApp: x-request-id header or a generated UUID).
      autoLogging: {
        // middie may rewrite req.url; originalUrl keeps the full path.
        ignore: (req) => {
          const url = ((req as { originalUrl?: string }).originalUrl ?? req.url)?.split('?')[0];
          return url === '/v1/health' || url === '/healthz' || url === '/readyz';
        },
      },
      customProps: () => ({ context: 'http' }),
      serializers: { req: serializeRequest },
    },
  };
}
