import path from 'node:path';
import { EXCLUDED_GUIDES } from './nav';

/**
 * Where each file of the repository's `docs/` folder is on the documentation site. The Markdown links between the
 * documents are written for the repository (`../developers/errors.md`, `19-api-keys.md#revoke`); the renderer maps
 * them here. A file with no page (an engineering document, FEATURES.md...) is not public: its link is shown as text.
 */

/** The repository root, from the docs app's folder (both `next build` and vitest run there). */
export const REPO_ROOT = path.resolve(process.cwd(), '../..');
export const DOCS_ROOT = path.join(REPO_ROOT, 'docs');
export const GUIDES_DIR = path.join(DOCS_ROOT, 'guides');
export const DEVELOPERS_DIR = path.join(DOCS_ROOT, 'developers');
/** The customer changelog (curated; the release steps in docs/engineering/contributing.md update it). */
export const CHANGELOG_FILE = path.join(GUIDES_DIR, 'changelog.md');
export const OPENAPI_FILE = path.join(DOCS_ROOT, 'engineering', 'openapi.yaml');
export const POSTMAN_FILE = path.join(DEVELOPERS_DIR, 'asset-tracker.postman_collection.json');

/** The site's fixed paths (without a language prefix). */
export const PATHS = {
  home: '/',
  guides: '/guides/',
  developers: '/developers/',
  api: '/api/',
  operations: '/api/operations/',
  changelog: '/changelog/',
  postman: '/downloads/asset-tracker.postman_collection.json',
  openapi: '/downloads/openapi.json',
} as const;

export const guidePath = (slug: string) => `/guides/${slug}/`;
export const developerPath = (slug: string) =>
  slug === 'README' ? '/developers/' : `/developers/${slug}/`;

const GUIDE_FILE = /^(\d{2}-[a-z0-9-]+)\.md$/;

export interface Target {
  /** The site path (`/guides/19-api-keys/`); a page path gets the language prefix, a file does not. */
  path: string;
  /** A page of the site (true) or a file to download or show (false). */
  page: boolean;
}

/**
 * The site path of a repository file (`docs/guides/19-api-keys.md`, forward slashes, relative to the repository
 * root), or null when it has no page on the site.
 */
export function targetOfRepoPath(repoPath: string): Target | null {
  const p = repoPath.replace(/\\/g, '/').replace(/\/+$/, '');
  if (p === 'docs/guides' || p === 'docs/guides/README.md')
    return { path: PATHS.guides, page: true };
  if (p === 'docs/guides/changelog.md') return { path: PATHS.changelog, page: true };
  if (p.startsWith('docs/guides/img/')) return { path: `/guides/img/${p.slice(16)}`, page: false };
  const guide = /^docs\/guides\/([^/]+)$/.exec(p);
  if (guide) {
    const m = GUIDE_FILE.exec(guide[1]!);
    return m && !EXCLUDED_GUIDES.has(m[1]!) ? { path: guidePath(m[1]!), page: true } : null;
  }
  if (p === 'docs/developers' || p === 'docs/developers/README.md')
    return { path: PATHS.developers, page: true };
  if (p === 'docs/developers/asset-tracker.postman_collection.json')
    return { path: PATHS.postman, page: false };
  const dev = /^docs\/developers\/([a-z0-9-]+)\.md$/.exec(p);
  if (dev) return { path: developerPath(dev[1]!), page: true };
  if (p === 'docs/engineering/openapi.yaml') return { path: PATHS.api, page: true };
  if (p === 'docs/API.md') return { path: PATHS.operations, page: true };
  return null;
}

/**
 * Where a link of a document points on the site: `href` as written in the Markdown of `sourceFile` (an absolute
 * path). External links and `#anchors` stay as they are; a repository link becomes a site path (with the language
 * prefix `prefix`, e.g. `/de`, for pages); null for a document that is not public (shown as text).
 */
export function rewriteHref(href: string, sourceFile: string, prefix = ''): string | null {
  if (/^(https?:|mailto:)/i.test(href)) return href;
  if (href.startsWith('#')) return href;
  if (/^[a-z][a-z0-9+.-]*:/i.test(href)) return null;
  const hash = href.indexOf('#');
  const file = hash >= 0 ? href.slice(0, hash) : href;
  const anchor = hash >= 0 ? href.slice(hash) : '';
  const absolute = path.resolve(path.dirname(sourceFile), decodeURI(file));
  const repoPath = path.relative(REPO_ROOT, absolute).replace(/\\/g, '/');
  if (repoPath.startsWith('..')) return null;
  const target = targetOfRepoPath(repoPath);
  if (!target) return null;
  return `${target.page ? prefix : ''}${target.path}${target.page ? anchor : ''}`;
}
