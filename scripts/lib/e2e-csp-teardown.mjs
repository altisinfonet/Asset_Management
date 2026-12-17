// @ts-check
import { existsSync, readFileSync } from 'node:fs';

/**
 * Playwright global teardown: fails the run when the static server received a CSP violation report (e2e-csp.mjs).
 * A page marked `csp-expected=1` provokes refusals on purpose; its reports are left out. Self-contained on purpose:
 * Playwright loads its global hooks with its own module loader, which does not share imports with the config.
 */
export default function cspTeardown() {
  const file = process.env.AT_CSP_REPORT_LOG;
  if (!file || !existsSync(file)) return;
  const lines = readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line.trim() && !line.includes('csp-expected=1'));
  if (lines.length > 0) {
    throw new Error(
      `${lines.length} Content Security Policy violation report(s) during the run:\n${lines.slice(0, 20).join('\n')}`,
    );
  }
}
