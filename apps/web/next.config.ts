import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { NextConfig } from 'next';
import { PHASE_DEVELOPMENT_SERVER } from 'next/constants.js';

/**
 * Production is a static export (`out/`), served by S3 + CloudFront (or Caddy self-hosted) with
 * `/v1` routed to the API at the edge, so no API URL is baked in.
 *
 * `rewrites()` is not allowed with `output: 'export'`, so the dev-only `/v1` proxy exists only
 * in the dev-server phase; `next build` never sees it (CI also fails on rewrites in the build).
 */
export default function config(phase: string): NextConfig {
  // The design-review gallery (/ui, app/ui/page.gallery.tsx) is a page only under `next dev` and in the mock
  // build the browser tests run against: a production export does not have it.
  const gallery = phase === PHASE_DEVELOPMENT_SERVER || process.env.NEXT_PUBLIC_API_MOCKS === '1';
  const base: NextConfig = {
    pageExtensions: [...(gallery ? ['gallery.tsx'] : []), 'tsx', 'ts', 'jsx', 'js'],
    reactStrictMode: true,
    images: { unoptimized: true },
    trailingSlash: true,
    turbopack: {
      root: path.resolve(__dirname, '../..'),
      // MSW 3 exports `msw/browser` with `"node": null` and no `import` or `browser` condition, so the
      // server-side render of the client components (which still bundles the mock worker's dynamic import)
      // cannot resolve it and `build:mock` fails. Mock builds only: point it at the package's browser
      // file. It never runs on the server (MockBoundary starts it in an effect).
      ...(process.env.NEXT_PUBLIC_API_MOCKS === '1'
        ? { resolveAlias: { 'msw/browser': './node_modules/msw/lib/browser/index.js' } }
        : {}),
    },
    // The mock API (MSW) is compiled in only for `dev:mock` and `build:mock`. Always defining the
    // flag makes it a build-time constant, so the production build drops the mock import as dead
    // code (verified by the `--built` check: no msw or mock code in out/).
    // NEXT_PUBLIC_WEB_VERSION: the release error tracking files events under (M6-MON-01).
    env: {
      NEXT_PUBLIC_API_MOCKS: process.env.NEXT_PUBLIC_API_MOCKS === '1' ? '1' : '0',
      NEXT_PUBLIC_WEB_VERSION: (
        JSON.parse(readFileSync(path.join(__dirname, 'package.json'), 'utf8')) as {
          version: string;
        }
      ).version,
    },
    // `build:mock` writes its export to out-mock/ so it never overwrites the production `out/`.
    ...(process.env.AT_EXPORT_DIR ? { distDir: process.env.AT_EXPORT_DIR } : {}),
  };

  if (phase === PHASE_DEVELOPMENT_SERVER) {
    const apiUrl = process.env.API_PROXY_URL ?? 'http://localhost:3000';
    // Opening the dev server from another device (http://<LAN-IP>:3001): Next blocks cross-origin dev
    // resources (its assets, HMR websocket) from hosts it does not know. DEV_ALLOWED_ORIGINS is a comma list
    // of hostnames or IPs, e.g. "192.168.1.101,my-laptop.local". Dev-server phase only; the export never sees it.
    const allowedDevOrigins = (process.env.DEV_ALLOWED_ORIGINS ?? '')
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean);
    return {
      ...base,
      ...(allowedDevOrigins.length > 0 ? { allowedDevOrigins } : {}),
      // Keep the exact /v1/health path; trailing-slash redirects would break the API.
      skipTrailingSlashRedirect: true,
      async rewrites() {
        return [{ source: '/v1/:path*', destination: `${apiUrl}/v1/:path*` }];
      },
    };
  }

  return { ...base, output: 'export' };
}
