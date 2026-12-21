#!/usr/bin/env node
// @ts-check
/**
 * Writes each page's own Content Security Policy into the website's export (SR-16, AUDIT B.119): `script-src 'self'`
 * with the SHA-256 hashes of the page's inline scripts, and `connect-src` with the API origin of site.config.ts (the
 * live prices). Run by `pnpm build` after `next build`; idempotent. Node reads site.config.ts directly (type
 * stripping), so the origin is the one the pages were built with.
 * Also writes the tab icon's link into each page (ED-103: the server puts the operator's icon there).
 *
 * Usage: node scripts/apply-csp.mjs [outDir]   (outDir defaults to SITE_EXPORT_DIR or out)
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyExportCsp } from '../../../scripts/lib/export-csp.mjs';
import { applyExportIcon } from '../../../scripts/lib/service-branding.mjs';
import { siteConfig } from '../site.config.ts';
import { siteMetaDirectives } from './lib/security-headers.mjs';

const appRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.resolve(appRoot, process.argv[2] ?? process.env.SITE_EXPORT_DIR ?? 'out');
applyExportIcon(outDir);
const { pages, inlineScripts } = applyExportCsp(outDir, siteMetaDirectives(siteConfig.apiUrl));
console.log(
  `CSP: ${pages} pages, ${inlineScripts} inline scripts hashed (${path.relative(appRoot, outDir)}; API ${siteConfig.apiUrl || 'this origin'})`,
);
