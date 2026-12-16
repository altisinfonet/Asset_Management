import { Marked, type Tokens } from 'marked';
import { rewriteHref } from './routes';

/**
 * Markdown to HTML for the documentation pages (at build time): GitHub-style heading ids with a link to each
 * heading, a table of contents (h2 and h3), links rewritten from repository paths to site paths, code blocks with a
 * copy button (src/components/page-enhancements.tsx makes it work), and wide tables that scroll in their own box.
 */

export interface TocEntry {
  depth: 2 | 3;
  id: string;
  text: string;
}

export interface RenderLabels {
  /** The copy button's text and accessible name, and the text after copying. */
  copy: string;
  copyLabel: string;
  copied: string;
  /** The heading link's accessible name, followed by the heading text. */
  anchor: string;
}

export interface RenderOptions {
  /** The absolute path of the Markdown file (relative links are resolved from it). */
  sourceFile: string;
  /** The language prefix of page links (`''` in English, `/de` in German). */
  prefix: string;
  labels: RenderLabels;
}

export interface Rendered {
  html: string;
  toc: TocEntry[];
  /** Every heading id of the page (the link checker checks `#anchors` against them). */
  ids: string[];
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Inline HTML to plain text (tags removed, the common entities decoded). */
export function htmlToText(html: string): string {
  return html
    .replace(/<[^>]+>/g, '')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .trim();
}

/** GitHub's heading anchor: "1. Choose the assets" -> "1-choose-the-assets" (punctuation dropped, spaces to -). */
export function slugify(innerHtml: string): string {
  return innerHtml
    .toLowerCase()
    .replace(/<[^>]+>/g, '')
    .replace(/&[a-z]+;|&#\d+;/g, '')
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .trim()
    .replace(/\s/g, '-');
}

/** Markdown inline syntax to plain text (descriptions). */
export function plainText(markdown: string): string {
  return markdown
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/[*_`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

type Parser = { parser: { parseInline(tokens: Tokens.Generic[]): string } };

export function renderMarkdown(
  source: string,
  { sourceFile, prefix, labels }: RenderOptions,
): Rendered {
  const toc: TocEntry[] = [];
  const ids: string[] = [];
  const seen = new Map<string, number>();
  const uniqueId = (base: string) => {
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base}-${count}`;
  };

  const marked = new Marked({
    gfm: true,
    renderer: {
      heading(this: Parser, token: Tokens.Heading) {
        const inner = this.parser.parseInline(token.tokens);
        const id = uniqueId(slugify(inner) || 'section');
        ids.push(id);
        const text = htmlToText(inner);
        if (token.depth === 2 || token.depth === 3) toc.push({ depth: token.depth, id, text });
        if (token.depth === 1) return `<h1 id="${escapeHtml(id)}">${inner}</h1>\n`;
        const anchor = `<a class="heading-anchor" data-pagefind-ignore="all" href="#${escapeHtml(id)}" aria-label="${escapeHtml(`${labels.anchor}: ${text}`)}">#</a>`;
        return `<h${token.depth} id="${escapeHtml(id)}">${inner} ${anchor}</h${token.depth}>\n`;
      },
      link(this: Parser, token: Tokens.Link) {
        const inner = this.parser.parseInline(token.tokens);
        const href = rewriteHref(token.href, sourceFile, prefix);
        if (href === null) return inner;
        const title = token.title ? ` title="${escapeHtml(token.title)}"` : '';
        const external = /^https?:/i.test(href);
        const download = href.startsWith('/downloads/') ? ' download' : '';
        return `<a href="${escapeHtml(href)}"${title}${external ? ' rel="noopener"' : ''}${download}>${inner}</a>`;
      },
      image(token: Tokens.Image) {
        const src = rewriteHref(token.href, sourceFile, prefix) ?? token.href;
        return `<img src="${escapeHtml(src)}" alt="${escapeHtml(token.text)}" loading="lazy" />`;
      },
      code(token: Tokens.Code) {
        const lang = (token.lang ?? '').trim().split(/\s+/)[0] ?? '';
        const cls = lang ? ` class="language-${escapeHtml(lang)}"` : '';
        const button = `<button type="button" class="copy-button" data-copy data-copied="${escapeHtml(labels.copied)}" aria-label="${escapeHtml(labels.copyLabel)}">${escapeHtml(labels.copy)}</button>`;
        // a long line scrolls inside the block (focusable, so a keyboard can scroll it too)
        return `<div class="code-block">${button}<pre tabindex="0"><code${cls}>${escapeHtml(token.text)}</code></pre></div>\n`;
      },
    },
  });

  const html = marked
    .parse(source, { async: false })
    // a wide table scrolls inside its own box instead of widening the page (phone width)
    .replace(/<table>/g, '<div class="table-wrap" tabindex="0"><table>')
    .replace(/<\/table>/g, '</table></div>');
  // ids written as HTML in the Markdown (`<a id="..."></a>`) are anchors too
  for (const m of html.matchAll(/\sid="([^"]+)"/g)) if (!ids.includes(m[1]!)) ids.push(m[1]!);
  return { html, toc, ids };
}
