// @ts-check
/**
 * SR-16 (AUDIT B.119): the Playwright runs of apps/web, apps/site and apps/docs check that no page breaks the Content
 * Security Policy. Their static server adds `report-uri` to the policy and appends every violation report of the run
 * to a file (`serve-static.mjs --csp-report=FILE`, `takeCspReport` in export-csp.mjs); the global setup
 * (e2e-csp-setup.mjs) empties it, the global teardown (e2e-csp-teardown.mjs) fails the run when a report came in,
 * whichever test caused it. The Playwright config names the file in `AT_CSP_REPORT_LOG`.
 */
import os from 'node:os';
import path from 'node:path';

/**
 * @param {string} app
 * @param {number} port
 */
export function cspReportLog(app, port) {
  return path.join(os.tmpdir(), `assettracker-${app}-csp-${port}.log`);
}
