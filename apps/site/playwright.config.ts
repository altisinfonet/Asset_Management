import { defineConfig } from '@playwright/test';

/**
 * Smoke suite of the public website against its static export (`out/`, build it first: `pnpm build`), served by
 * scripts/serve-static.mjs on its own port (not 3005, so a running local copy is not in the way).
 *
 *   PW_CHANNEL=chrome|msedge   use an installed browser instead of the Playwright download
 *   SITE_E2E_PORT              port of the test server (default 4183)
 */
const port = Number(process.env.SITE_E2E_PORT) || 4183;

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? undefined : '25%',
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: {
    baseURL: `http://localhost:${port}`,
    channel: process.env.PW_CHANNEL || undefined,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: `node scripts/serve-static.mjs out --port=${port}`,
    port,
    reuseExistingServer: false,
  },
});
