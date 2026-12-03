import type { FastifyInstance } from 'fastify';
import { APP_VERSION_PATTERN, versionAtLeast } from '../config/app-version.js';
import { PROBLEM_CONTENT_TYPE, toProblemBody } from './problem.js';
import { REQUEST_ID_HEADER } from './request-id.js';

/** Sent by the mobile app on every request (ED-56): its own version, `a.b.c`. */
export const APP_VERSION_HEADER = 'x-app-version';
/** Answered to a request that carried {@link APP_VERSION_HEADER}: the oldest app version served. */
export const APP_MIN_VERSION_HEADER = 'x-app-min-version';
/** Answered with {@link APP_MIN_VERSION_HEADER} when the server knows a newer release. */
export const APP_LATEST_VERSION_HEADER = 'x-app-latest-version';

/**
 * Paths an app of any version may still call: how it learns what to do (capabilities), the probes and
 * the contract. Everything else refuses an app below the minimum.
 */
const ALWAYS_SERVED = new Set([
  '/v1/capabilities',
  '/v1/health',
  '/v1/version',
  '/v1/openapi.json',
  '/healthz',
  '/readyz',
]);

export interface AppVersionPolicy {
  min: string;
  latest?: string;
  /** `type` URI prefix of problem documents (PROBLEM_TYPE_BASE). */
  problemTypeBase: string;
}

/** The app version a request announced; `undefined` when absent or not `a.b.c` (then nothing is checked). */
export function announcedAppVersion(value: string | string[] | undefined): string | undefined {
  const v = Array.isArray(value) ? value[0] : value;
  return v !== undefined && APP_VERSION_PATTERN.test(v.trim()) ? v.trim() : undefined;
}

/**
 * The minimum app version (M3-QA-03, ED-56), for every tenant and before authentication:
 *  - a request carrying `X-App-Version` gets `X-App-Min-Version` (and `X-App-Latest-Version` when set) on
 *    its response, so a signed-in app learns of a raised minimum on its next request, without a restart;
 *  - a request carrying a version below the minimum is refused with `426 app-update-required` before
 *    any route runs (nothing is read or written), except the paths in {@link ALWAYS_SERVED};
 *  - a request without the header (the web app, scripts, integrations, apps before 0.3.6) is never
 *    checked here.
 * The version is also put on the request context, so every log line of the request carries it.
 */
export function registerAppVersionCheck(fastify: FastifyInstance, policy: AppVersionPolicy): void {
  fastify.addHook('onRequest', async (request, reply) => {
    const version = announcedAppVersion(request.headers[APP_VERSION_HEADER]);
    if (!version) return;
    if (request.requestContext) request.requestContext.appVersion = version;
    void reply.header(APP_MIN_VERSION_HEADER, policy.min);
    if (policy.latest) void reply.header(APP_LATEST_VERSION_HEADER, policy.latest);
    const path = request.url.split('?')[0]!;
    if (versionAtLeast(version, policy.min) || ALWAYS_SERVED.has(path)) return;
    const body = toProblemBody('app-update-required', {
      base: policy.problemTypeBase,
      detail: `This server needs version ${policy.min} or newer of the app; this app is ${version}. Update the app.`,
      requestId: request.id,
      instance: path,
      extensions: {
        min_app_version: policy.min,
        ...(policy.latest ? { latest_app_version: policy.latest } : {}),
      },
    });
    return reply
      .status(426)
      .headers({ 'content-type': PROBLEM_CONTENT_TYPE, [REQUEST_ID_HEADER]: request.id })
      .send(body);
  });
}
