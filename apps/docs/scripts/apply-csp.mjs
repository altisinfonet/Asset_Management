#!/usr/bin/env node
// @ts-check
/**
 * Writes each page's own script policy into the documentation site's export (SR-16, AUDIT B.119): `script-src` with
 * the SHA-256 hashes of the page's inline scripts. Run by `pnpm build` after `next build`; idempotent.
 * Also writes the tab icon's link into each page (ED-103: the server puts the operator's icon there).
 *
 * Usage: node scripts/apply-csp.mjs [outDir]
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyExportCsp } from '../../../scripts/lib/export-csp.mjs';
import { applyExportIcon } from '../../../scripts/lib/service-branding.mjs';
import { DOCS_META_DIRECTIVES } from './lib/security-headers.mjs';

const appRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.resolve(appRoot, process.argv[2] ?? process.env.DOCS_EXPORT_DIR ?? 'out');
applyExportIcon(outDir);
const { pages, inlineScripts } = applyExportCsp(outDir, DOCS_META_DIRECTIVES);
console.log(
  `CSP: ${pages} pages, ${inlineScripts} inline scripts hashed (${path.relative(appRoot, outDir)})`,
);
