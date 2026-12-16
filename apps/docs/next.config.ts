import path from 'node:path';
import type { NextConfig } from 'next';

/**
 * The documentation site is a static export (`out/`): plain files on any static host or CDN, no Node runtime, like
 * the website (apps/site). After `next build`, scripts/build-search-index.mjs adds the Pagefind search index
 * (`out/pagefind/`). `DOCS_EXPORT_DIR` writes the export elsewhere (a second copy with other `NEXT_PUBLIC_DOCS_*`
 * settings without overwriting `out/`).
 */
const config: NextConfig = {
  reactStrictMode: true,
  output: 'export',
  images: { unoptimized: true },
  trailingSlash: true,
  turbopack: { root: path.resolve(__dirname, '../..') },
  // one root layout per language (app/(en), app/[lang]): the 404 page is its own document (app/global-not-found.tsx)
  experimental: { globalNotFound: true },
  ...(process.env.DOCS_EXPORT_DIR ? { distDir: process.env.DOCS_EXPORT_DIR } : {}),
};

export default config;
