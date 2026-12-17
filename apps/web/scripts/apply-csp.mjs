#!/usr/bin/env node
// @ts-check
/**
 * Writes the script policy into every page of the export (SR-16, AUDIT B.119): each page gets a
 * `<meta http-equiv="Content-Security-Policy">` with `script-src` = lib/security-headers.mjs's sources plus the
 * SHA-256 hashes of the page's own inline scripts. Run by `pnpm build` (out/) and `pnpm build:mock` (out-mock/) after
 * `next build`; idempotent.
 *
 * Usage: node scripts/apply-csp.mjs [outDir]
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyExportCsp } from '../../../scripts/lib/export-csp.mjs';
import { WEB_META_DIRECTIVES } from './lib/security-headers.mjs';

const appRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.resolve(appRoot, process.argv[2] ?? 'out');
const { pages, inlineScripts } = applyExportCsp(outDir, WEB_META_DIRECTIVES);
console.log(
  `CSP: ${pages} pages, ${inlineScripts} inline scripts hashed (${path.relative(appRoot, outDir)})`,
);
