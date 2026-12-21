import { defineConfig, type PlaywrightTestConfig } from '@playwright/test';
import { cspReportLog } from '../../scripts/lib/e2e-csp.mjs';

/**
 * Routing and smoke e2e for the web app.
 *
 *   E2E_TARGET=static (default)  serves the MOCK export `out-mock/` (pnpm build:mock) with scripts/serve-static.mjs
 *   E2E_TARGET=dev               runs `next dev` with the mock API (scripts/dev-mock.mjs)
 *   E2E_TARGET=real              project `real`: the REAL stack. Serves the production export `out/` (pnpm build)
 *                                with `/v1` proxied to the compose API (E2E_API_URL, default http://localhost:3000)
 *                                and drives e2e-real/ against the seeded demo tenant; Mailpit (E2E_MAILPIT_URL,
 *                                default http://localhost:8025) shows the mails.
 *   E2E_WEB_URL=<url>           with E2E_TARGET=real: drive an already running web instead of a local server, e.g. the
 *                                production image (`docker compose --profile static up`, http://localhost:3004)
 *   E2E_FALLBACK=404|index|none  SPA-fallback mode of the static server (see serve-static.mjs)
 *   PW_CHANNEL=chrome|msedge     use an installed browser instead of the Playwright download
 *
 * Every screen sits behind the auth guard, so the mock suites run against the MSW mock API (docs/engineering/openapi.yaml
 * contract); `pnpm test:e2e` builds out-mock/ first, `pnpm test:e2e:run` reuses an existing build, and
 * `pnpm test:e2e:real` runs the real-stack project against `docker compose up` (needs `pnpm build` first).
 * Optional in CI (needs a browser).
 */
const target = process.env.E2E_TARGET ?? 'static';
const fallback = process.env.E2E_FALLBACK ?? '404';
const port =
  Number(process.env.E2E_PORT) || (target === 'dev' ? 3101 : target === 'real' ? 4174 : 4173);
const apiUrl = process.env.E2E_API_URL ?? 'http://localhost:3000';
// the real stack's object storage, as the browser reaches it (S3_PUBLIC_ENDPOINT): allowed by the CSP
const filesOrigin = process.env.E2E_FILES_ORIGIN ?? 'http://localhost:9000';
// the mock build's storage, and the two addresses of the Storage settings (e2e/operator-storage.spec.ts, ED-102), which
// a real web server learns from the api
const mockFilesOrigins = [
  filesOrigin,
  `https://${'ab'.repeat(16)}.r2.cloudflarestorage.com`,
  'https://acme-files.s3.ap-south-1.amazonaws.com',
].join(',');
// AUDIT B.119: a running web (the production image) instead of the local server; its CSP has no report-uri
const webUrl = target === 'real' ? process.env.E2E_WEB_URL : undefined;
// SR-16 (AUDIT B.119): the static server collects the run's CSP violation reports; the teardown fails on any
const cspLog = cspReportLog('web', port);
process.env.AT_CSP_REPORT_LOG = target === 'dev' || webUrl ? '' : cspLog;
const cspHooks: PlaywrightTestConfig =
  target === 'dev' || webUrl
    ? {}
    : {
        globalSetup: '../../scripts/lib/e2e-csp-setup.mjs',
        globalTeardown: '../../scripts/lib/e2e-csp-teardown.mjs',
      };

const common: PlaywrightTestConfig = {
  ...cspHooks,
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: {
    baseURL: webUrl ?? `http://localhost:${port}`,
    channel: process.env.PW_CHANNEL || undefined,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
};

export default target === 'real'
  ? defineConfig({
      ...common,
      // One signed-in story that builds on its own data: strictly in order, one worker.
      fullyParallel: false,
      workers: 1,
      retries: 0,
      timeout: 60_000,
      projects: [{ name: 'real', testDir: './e2e-real' }],
      webServer: webUrl
        ? undefined
        : {
            command: `node scripts/serve-static.mjs out --port=${port} --fallback=${fallback} --proxy=${apiUrl} --files-origin=${filesOrigin} --csp-report=${cspLog}`,
            port,
            // Never reuse: a leftover server on this port may proxy /v1 to a different (or dead) API stack.
            reuseExistingServer: false,
          },
    })
  : defineConfig({
      ...common,
      testDir: './e2e',
      // Playwright's default (half the logical cores) oversubscribes a developer machine: on 28 logical
      // cores the 14 Chromes rendering Next pages and running axe kept the CPU above 95 % for 95 s with
      // a run queue of up to 618 threads, and a starved renderer froze for ~6 s (no frame, no fetch
      // answered by the mock service worker), so a 5 s `expect` timed out (AUDIT B.28; the scan-burst
      // and auth axe timeouts of B.27 are the same starvation). A quarter of the cores keeps the queue
      // short (max 90, CPU 55 % on average) for about 30 % more wall time. CI keeps the default.
      workers: process.env.CI ? undefined : '25%',
      webServer:
        target === 'dev'
          ? {
              command: `node scripts/dev-mock.mjs --port ${port}`,
              port,
              reuseExistingServer: !process.env.CI,
              timeout: 120_000,
            }
          : {
              command: `node scripts/serve-static.mjs out-mock --port=${port} --fallback=${fallback} --files-origin=${mockFilesOrigins} --csp-report=${cspLog}${
                process.env.E2E_REDIRECT_SLASH ? ' --redirect-slash' : ''
              }`,
              port,
              reuseExistingServer: !process.env.CI,
            },
    });
