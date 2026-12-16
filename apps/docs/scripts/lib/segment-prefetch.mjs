// @ts-check
/**
 * Next.js segment-prefetch files in a static export (ADR-0002 amendment, "Segment prefetch files").
 *
 * With `output: 'export'` the client router prefetches every visible `<Link>` as ONE FLAT file per segment, next to
 * the page: the segment path `/!KGFwcCk/settings/$d$section/__PAGE__` is requested as
 *
 *   /settings/fields/__next.!KGFwcCk.settings.$d$section.__PAGE__.txt          (`/` becomes `.`)
 *
 * (`convertSegmentPathToStaticExportFilename` in next/dist/shared/lib/segment-cache/segment-value-encoding.js).
 * The Windows build of Next 16.4 (Turbopack) writes the same data NESTED after the first segment:
 *
 *   /settings/fields/__next.!KGFwcCk/settings/$d$section/__PAGE__.txt
 *
 * so the flat request is a 404 on every static host (the app falls back to a normal navigation, but every visible
 * link logs a failed request). `segmentPrefetchNestedPath` is the one definition of the mapping; the local static
 * server uses it, and the Caddyfile and the CloudFront Function in the ADR express the same rule.
 *
 * A segment key never contains `.` (route names are plain segments, `$d$param` markers, `__PAGE__`, or base64url
 * behind a `!` prefix, and Next encodes anything unusual), so splitting on `.` is lossless.
 */

import { existsSync, readdirSync } from 'node:fs';

/** `<dir>/__next.<seg1>.<seg2>...<segN>.txt`, N >= 1 (one segment, such as `__next._tree.txt`, is already flat). */
const FLAT_NAME = /^__next\.([^/]+)\.txt$/;

/**
 * Maps a flat segment-prefetch request path to the nested file the Windows export writes, or `null` when the path
 * is not a segment-prefetch name with two or more segments, or is unsafe (`.` / `..` segments, a backslash or NUL,
 * an empty segment). The result is only a candidate: the caller serves it when the file exists, so a Linux export
 * (which is already flat) and a Windows export (nested) both work.
 *
 * @param {string} pathname a decoded URL pathname without the query string, for example
 *   `/settings/fields/__next.!KGFwcCk.settings.$d$section.__PAGE__.txt`
 * @returns {string | null} the nested pathname, for example
 *   `/settings/fields/__next.!KGFwcCk/settings/$d$section/__PAGE__.txt`
 */
export function segmentPrefetchNestedPath(pathname) {
  if (!pathname.startsWith('/') || /[\\\0]/.test(pathname)) return null;
  const slash = pathname.lastIndexOf('/');
  const dir = pathname.slice(0, slash + 1);
  const dirSegments = dir.split('/');
  if (dirSegments.some((segment) => segment === '.' || segment === '..')) return null;

  const match = FLAT_NAME.exec(pathname.slice(slash + 1));
  if (!match) return null;
  const segments = /** @type {string} */ (match[1]).split('.');
  if (segments.length < 2 || segments.some((segment) => segment === '')) return null;
  const [first, ...rest] = segments;
  return `${dir}__next.${first}/${rest.join('/')}.txt`;
}

/**
 * Whether an export directory holds nested segment-prefetch files (`<route>/__next.<seg1>/<seg2>.../<segN>.txt`,
 * the Windows layout). Such an export works behind `scripts/serve-static.mjs`, but must not be uploaded to a static
 * host as is: CloudFront and Caddy serve the flat names the client asks for (ADR-0002 "Segment prefetch files").
 *
 * @param {string} outDir
 * @returns {boolean}
 */
export function hasNestedSegmentFiles(outDir) {
  if (!existsSync(outDir)) return false;
  return readdirSync(outDir, { recursive: true, withFileTypes: true }).some(
    (entry) => entry.isDirectory() && entry.name.startsWith('__next.'),
  );
}
