import path from 'node:path';
import type { NextConfig } from 'next';

/**
 * The public website is a static export (`out/`): plain files on any static host or CDN, no Node runtime.
 * `SITE_EXPORT_DIR` writes the export elsewhere (used to build a second copy with other `NEXT_PUBLIC_SITE_*`
 * settings, for example another product name, without overwriting `out/`).
 */
const config: NextConfig = {
  reactStrictMode: true,
  output: 'export',
  images: { unoptimized: true },
  trailingSlash: true,
  turbopack: { root: path.resolve(__dirname, '../..') },
  ...(process.env.SITE_EXPORT_DIR ? { distDir: process.env.SITE_EXPORT_DIR } : {}),
};

export default config;
