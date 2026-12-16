import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { DOCS_LANGUAGES, localePath } from '@/i18n/languages';
import { allPagePaths, developerSlugs, getPage, guideSlugs, listPages, type Page } from './content';
import { renderMarkdown } from './markdown';
import { DEVELOPER_GROUPS, GUIDE_GROUPS, POPULAR_GUIDES } from './nav';
import { DEVELOPERS_DIR, GUIDES_DIR, PATHS, rewriteHref } from './routes';
import { publicOperations, redocAnchor } from '@/views/api-pages';
import { existsSync } from 'node:fs';

const LABELS = {
  copy: 'Copy',
  copyLabel: 'Copy the code',
  copied: 'Copied',
  anchor: 'Link to this section',
};

/** Every Markdown page of the site, rendered once (English). */
function renderAll(): Page[] {
  return [
    ...listPages('guides').map((p) => getPage('guides', p.slug, 'en', LABELS)!),
    ...listPages('developers').map((p) => getPage('developers', p.slug, 'en', LABELS)!),
    getPage('changelog', 'changelog', 'en', LABELS)!,
  ];
}

/** The `href`s of an HTML fragment. */
function hrefs(html: string): string[] {
  return [...html.matchAll(/<a [^>]*href="([^"]+)"/g)].map((m) => m[1]!.replace(/&amp;/g, '&'));
}

describe('content loader', () => {
  const pages = renderAll();

  it('builds every guide (but the Expo Go test guide) and every developer page', () => {
    expect(guideSlugs()).not.toContain('10-mobile-app-testing');
    expect(guideSlugs().length).toBeGreaterThanOrEqual(27);
    expect(developerSlugs()).toEqual(
      expect.arrayContaining([
        'README',
        'getting-started',
        'authentication',
        'errors',
        'pagination',
        'idempotency',
        'etag-and-if-match',
        'webhooks',
        'rate-limits',
        'deprecation-policy',
        'changelog',
      ]),
    );
    for (const page of pages) {
      expect(page.title, page.path).not.toBe('');
      expect(page.description, page.path).not.toBe('');
      expect(page.html.length, page.path).toBeGreaterThan(200);
    }
  });

  it('puts every guide and developer page in exactly one sidebar group, and names only files that exist', () => {
    for (const [groups, slugs] of [
      [GUIDE_GROUPS, guideSlugs()],
      [DEVELOPER_GROUPS, developerSlugs()],
    ] as const) {
      const listed = groups.flatMap((g) => g.slugs);
      expect(new Set(listed).size).toBe(listed.length);
      expect([...listed].sort()).toEqual([...slugs].sort());
    }
    for (const slug of POPULAR_GUIDES) expect(guideSlugs()).toContain(slug);
  });

  it('hides the repository-only blocks and replaces nothing else', () => {
    const readme = pages.find((p) => p.path === PATHS.developers)!;
    expect(readme.html).not.toContain('Where these pages live');
    expect(readme.html).not.toContain('docs-site:hide');
    const changelog = pages.find((p) => p.path === PATHS.changelog)!;
    expect(changelog.html).not.toContain('Repository note');
  });

  it('has no broken internal link: every link to a page and every #anchor resolves', () => {
    const byPath = new Map(pages.map((p) => [p.path, new Set(p.ids)]));
    const known = new Set(allPagePaths());
    const files = new Set<string>([PATHS.postman, PATHS.openapi]);
    const broken: string[] = [];
    for (const page of pages) {
      for (const href of hrefs(page.html)) {
        if (/^(https?:|mailto:)/.test(href)) continue;
        const [target, anchor] = href.split('#') as [string, string | undefined];
        const targetPath = target === '' ? page.path : target;
        if (targetPath.startsWith('/guides/img/')) {
          if (!existsSync(path.join(GUIDES_DIR, 'img', targetPath.slice(12))))
            broken.push(`${page.path} -> ${href} (no image)`);
          continue;
        }
        if (files.has(targetPath)) continue;
        if (!known.has(targetPath)) {
          broken.push(`${page.path} -> ${href} (no page)`);
          continue;
        }
        // anchors are checked on the Markdown pages (the API reference's anchors are Redoc's)
        const ids = byPath.get(targetPath);
        if (anchor && ids && !ids.has(decodeURIComponent(anchor)))
          broken.push(`${page.path} -> ${href} (no anchor)`);
      }
    }
    expect(broken).toEqual([]);
  });

  it('shows every image of a guide from /guides/img/, and each image exists', () => {
    const missing: string[] = [];
    for (const page of pages)
      for (const m of page.html.matchAll(/<img src="([^"]+)"/g)) {
        const src = m[1]!;
        if (
          !src.startsWith('/guides/img/') ||
          !existsSync(path.join(GUIDES_DIR, 'img', src.slice(12)))
        )
          missing.push(`${page.path}: ${src}`);
      }
    expect(missing).toEqual([]);
  });

  it('renders a page in every language (English text until a translation exists) with prefixed links', () => {
    for (const lang of DOCS_LANGUAGES) {
      const page = getPage('guides', '19-api-keys', lang, LABELS)!;
      expect(page.contentLang).toBe('en');
      if (lang !== 'en') expect(page.html).toContain(`href="/${lang}/developers/`);
      expect(localePath(lang, page.path)).toMatch(/\/guides\/19-api-keys\/$/);
    }
    expect(getPage('guides', 'no-such-guide', 'en', LABELS)).toBeNull();
    expect(getPage('guides', '10-mobile-app-testing', 'en', LABELS)).toBeNull();
  });
});

describe('link rewriting', () => {
  const guide = path.join(GUIDES_DIR, '20-use-the-api.md');
  const dev = path.join(DEVELOPERS_DIR, 'README.md');

  it('maps repository links to site paths, with the language prefix on pages only', () => {
    expect(rewriteHref('19-api-keys.md#revoke-a-key', guide)).toBe(
      '/guides/19-api-keys/#revoke-a-key',
    );
    expect(rewriteHref('../developers/README.md', guide, '/de')).toBe('/de/developers/');
    expect(rewriteHref('../developers/', guide)).toBe('/developers/');
    expect(rewriteHref('errors.md', dev)).toBe('/developers/errors/');
    expect(rewriteHref('../guides/18-webhooks.md', dev)).toBe('/guides/18-webhooks/');
    expect(rewriteHref('asset-tracker.postman_collection.json', dev, '/fr')).toBe(PATHS.postman);
    expect(rewriteHref('../engineering/openapi.yaml', dev)).toBe('/api/');
    expect(rewriteHref('../API.md', dev)).toBe('/api/operations/');
    expect(rewriteHref('img/x.png', guide, '/ar')).toBe('/guides/img/x.png');
    expect(rewriteHref('README.md', guide)).toBe('/guides/');
    expect(rewriteHref('changelog.md', guide)).toBe('/changelog/');
  });

  it('shows links to unpublished documents as text, keeps external links and anchors', () => {
    expect(rewriteHref('../engineering/ci.md', dev)).toBeNull();
    expect(rewriteHref('../../packages/api-client/README.md', dev)).toBeNull();
    expect(rewriteHref('10-mobile-app-testing.md', guide)).toBeNull();
    expect(rewriteHref('https://example.org/a', guide)).toBe('https://example.org/a');
    expect(rewriteHref('mailto:a@example.org', guide)).toBe('mailto:a@example.org');
    expect(rewriteHref('#steps', guide)).toBe('#steps');
    expect(rewriteHref('javascript:alert(1)', guide)).toBeNull();
  });
});

describe('markdown rendering', () => {
  const render = (md: string) =>
    renderMarkdown(md, { sourceFile: path.join(GUIDES_DIR, 'x.md'), prefix: '', labels: LABELS });

  it('gives headings GitHub ids, a link each and a table of contents', () => {
    const r = render('## 1. Choose the assets\n\n### Why?\n\n## 1. Choose the assets\n');
    expect(r.ids).toEqual(['1-choose-the-assets', 'why', '1-choose-the-assets-1']);
    expect(r.toc.map((e) => e.depth)).toEqual([2, 3, 2]);
    expect(r.html).toContain(
      '<a class="heading-anchor" data-pagefind-ignore="all" href="#why" aria-label="Link to this section: Why?">#</a>',
    );
  });

  it('puts a copy button on each code block and escapes its text', () => {
    const r = render('```sh\ncurl "$A" -H "X: <b>"\n```\n');
    expect(r.html).toContain('class="copy-button"');
    expect(r.html).toContain('aria-label="Copy the code"');
    expect(r.html).toContain(
      '<code class="language-sh">curl &quot;$A&quot; -H &quot;X: &lt;b&gt;&quot;</code>',
    );
  });

  it('wraps tables so they scroll on a phone', () => {
    expect(render('| a | b |\n| - | - |\n| 1 | 2 |\n').html).toContain(
      '<div class="table-wrap" tabindex="0"><table>',
    );
  });
});

describe('API operations', () => {
  it('lists the public operations without the operator console, each with a Redoc anchor', () => {
    const groups = publicOperations();
    const ops = groups.flatMap((g) => g.operations);
    expect(ops.length).toBeGreaterThan(300);
    expect(groups.map((g) => g.tag)).not.toContain('Operator');
    expect(ops.some((o) => o.path.startsWith('/v1/operator/'))).toBe(false);
    expect(new Set(ops.map((o) => o.id)).size).toBe(ops.length);
    expect(redocAnchor('Custom fields', 'listCustomFields')).toBe(
      '#tag/Custom-fields/operation/listCustomFields',
    );
  });
});
