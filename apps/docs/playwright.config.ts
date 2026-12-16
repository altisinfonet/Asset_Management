import { defineConfig } from '@playwright/test';

/**
 * Smoke suite of the documentation site against its static export (`out/`, build it first: `pnpm build`, which also
 * writes the search index), served by scripts/serve-static.mjs on its own port (not 3006, so a running local copy is
 * not in the way).
 *
 *   PW_CHANNEL=chrome|msedge   use an installed browser instead of the Playwright download
 *   DOCS_E2E_PORT              port of the test server (default 4186)
 *   DOCS_SCREENSHOTS=<dir>     also save a screenshot of each page checked (for a visual review)
 */
const port = Number(process.env.DOCS_E2E_PORT) || 4186;

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? undefined : '25%',
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  timeout: 60_000,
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
