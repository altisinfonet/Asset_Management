// @ts-check
import { rmSync } from 'node:fs';

/**
 * Playwright global setup: the run starts with no CSP violation report (e2e-csp.mjs). Self-contained on purpose:
 * Playwright loads its global hooks with its own module loader, which does not share imports with the config.
 */
export default function cspSetup() {
  const file = process.env.AT_CSP_REPORT_LOG;
  if (file) rmSync(file, { force: true });
}
