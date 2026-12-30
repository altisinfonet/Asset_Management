import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { Marked, type Tokens } from 'marked';
import { siteConfig } from '@site/config';

/**
 * The help pages: the user guides of docs/guides/*.md (the one source), rendered to HTML at build time. The product
 * name in the guide text is replaced with the configured one; links between guides point to their help pages,
 * screenshots to /help/img (copied by scripts/copy-guide-images.mjs), and links to repository documents that are
 * not public are shown as plain text.
 */

/** Where the guides live, from the site's folder (both `next build` and vitest run there). */
export const GUIDES_DIR = path.resolve(process.cwd(), '../../docs/guides');

/** The name the guides are written with. */
const SOURCE_NAME = 'Axemtra';

/** Notes meant for the repository only; never published (as on the documentation site). */
const HIDDEN = /<!--\s*docs-site:hide:start\s*-->[\s\S]*?<!--\s*docs-site:hide:end\s*-->/g;

/**
 * Guides that are not for customers: 10 is the founder's Expo Go test guide (a development set-up), replaced by
 * the store apps at launch; 32 is the sales demo organisation, for our own team only.
 */
const EXCLUDED = new Set(['10-mobile-app-testing', '32-sales-demo-organisation']);

export interface GuideSummary {
  /** File name without `.md`, e.g. `03-print-and-apply-labels`; the page is /help/<slug>/. */
  slug: string;
  /** The guide's number (01 -> 1). */
  number: number;
  title: string;
  /** The guide's first paragraph as plain text. */
  description: string;
}

export interface Guide extends GuideSummary {
  html: string;
}

const GUIDE_FILE = /^(\d{2})-[a-z0-9-]+\.md$/;

/** The product name of the settings in place of the one the guides are written with. */
export function withProductName(text: string): string {
  return text.split(SOURCE_NAME).join(siteConfig.productName);
}

/** GitHub-style heading anchor: "1. Choose the assets" -> "1-choose-the-assets". */
export function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/<[^>]+>/g, '')
    .replace(/&[a-z]+;|&#\d+;/g, '')
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .trim()
    .replace(/\s/g, '-');
}

/** Markdown inline syntax to plain text (for the description). */
function plain(markdown: string): string {
  return markdown
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function escapeAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

/**
 * Where a link of a guide points on the site, or `null` for a repository document that is not published (shown as
 * text). Exported for the tests.
 */
export function rewriteHref(href: string): string | null {
  if (/^(https?:|mailto:)/i.test(href)) return href;
  if (href.startsWith('#')) return href;
  const guide = /^(\d{2}-[a-z0-9-]+)\.md(#.*)?$/.exec(href);
  if (guide) {
    const slug = guide[1] as string;
    return EXCLUDED.has(slug) ? null : `/help/${slug}/${guide[2] ?? ''}`;
  }
  if (/^README\.md(#.*)?$/.test(href)) return '/help/';
  return null;
}

/** Image path of a guide (`img/x.png`) on the site. */
export function rewriteImage(href: string): string {
  return href.startsWith('img/') ? `/help/${href}` : href;
}

function renderer() {
  return new Marked({
    gfm: true,
    renderer: {
      heading(
        this: { parser: { parseInline(tokens: Tokens.Generic[]): string } },
        token: Tokens.Heading,
      ) {
        const inner = this.parser.parseInline(token.tokens);
        return `<h${token.depth} id="${escapeAttr(slugify(inner))}">${inner}</h${token.depth}>\n`;
      },
      link(
        this: { parser: { parseInline(tokens: Tokens.Generic[]): string } },
        token: Tokens.Link,
      ) {
        const inner = this.parser.parseInline(token.tokens);
        const href = rewriteHref(token.href);
        if (href === null) return inner;
        const title = token.title ? ` title="${escapeAttr(token.title)}"` : '';
        return `<a href="${escapeAttr(href)}"${title}>${inner}</a>`;
      },
      image(token: Tokens.Image) {
        return `<img src="${escapeAttr(rewriteImage(token.href))}" alt="${escapeAttr(token.text)}" loading="lazy" />`;
      },
    },
  });
}

/** Splits a guide into its title (the `# ` line), and the rest. */
function splitTitle(source: string): { title: string; body: string } {
  const match = /^#\s+(.+)\r?\n/m.exec(source);
  if (!match) return { title: '', body: source };
  const title = match[1]!.replace(/^\d+\.\s+/, '').trim();
  return {
    title,
    body: source.slice(0, match.index) + source.slice(match.index + match[0].length),
  };
}

function firstParagraph(body: string): string {
  const para = body
    .split(/\r?\n\s*\r?\n/)
    .map((p) => p.trim())
    .find((p) => p && !p.startsWith('#') && !p.startsWith('|') && !p.startsWith('!['));
  return plain(para ?? '');
}

function readGuide(file: string): { summary: GuideSummary; body: string } {
  const slug = file.replace(/\.md$/, '');
  const source = withProductName(
    readFileSync(path.join(GUIDES_DIR, file), 'utf8').replace(HIDDEN, ''),
  );
  const { title, body } = splitTitle(source);
  return {
    summary: { slug, number: Number(slug.slice(0, 2)), title, description: firstParagraph(body) },
    body,
  };
}

/** Every public guide, in number order. */
export function listGuides(): GuideSummary[] {
  return readdirSync(GUIDES_DIR)
    .filter((file) => GUIDE_FILE.test(file) && !EXCLUDED.has(file.replace(/\.md$/, '')))
    .sort()
    .map((file) => readGuide(file).summary);
}

/** One guide with its HTML, or null when there is no such public guide. */
export function getGuide(slug: string): Guide | null {
  if (EXCLUDED.has(slug) || !GUIDE_FILE.test(`${slug}.md`)) return null;
  const files = readdirSync(GUIDES_DIR);
  if (!files.includes(`${slug}.md`)) return null;
  const { summary, body } = readGuide(`${slug}.md`);
  // a wide table scrolls inside its own box instead of widening the page (phone width)
  const html = renderer()
    .parse(body, { async: false })
    .replace(/<table>/g, '<div class="table-wrap" tabindex="0"><table>')
    .replace(/<\/table>/g, '</table></div>');
  return { ...summary, html };
}
