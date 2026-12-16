#!/usr/bin/env node
// @ts-check
/**
 * The search index of the documentation site (Pagefind 1.6, MIT): runs after `next build` over the static export and
 * writes `out/pagefind/` (the index in chunks plus `pagefind.js`, which the search dialog loads). One index per page
 * language (`<html lang>`); only the text inside `data-pagefind-body` (the article of each page, the list of API
 * operations) is indexed, without the parts marked `data-pagefind-ignore` (sidebar copies, notes, previous / next).
 * The index is plain static files: any static host serves it, no search server.
 *
 * Usage: node scripts/build-search-index.mjs [outDir]   (default: out, or DOCS_EXPORT_DIR)
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as pagefind from 'pagefind';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.resolve(here, '..', process.argv[2] ?? process.env.DOCS_EXPORT_DIR ?? 'out');
if (!existsSync(path.join(out, 'index.html'))) {
  console.error(`search index: ${out} has no index.html (run next build first)`);
  process.exit(1);
}

const { index, errors } = await pagefind.createIndex({});
if (!index) throw new Error(`pagefind: ${errors.join('; ')}`);
const added = await index.addDirectory({ path: out });
if (added.errors.length) throw new Error(`pagefind: ${added.errors.join('; ')}`);
const written = await index.writeFiles({ outputPath: path.join(out, 'pagefind') });
if (written.errors.length) throw new Error(`pagefind: ${written.errors.join('; ')}`);
await pagefind.close();
console.log(
  `search index: ${added.page_count} pages -> ${path.relative(process.cwd(), written.outputPath)}`,
);
