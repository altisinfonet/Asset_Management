import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { docsConfig } from '@docs/config';
import type { DocsLanguage } from '@/i18n/languages';
import { localePath } from '@/i18n/languages';
import { plainText, renderMarkdown, type RenderLabels, type TocEntry } from './markdown';
import { DEVELOPER_GROUPS, EXCLUDED_GUIDES, GUIDE_GROUPS, type NavGroup } from './nav';
import {
  CHANGELOG_FILE,
  DEVELOPERS_DIR,
  developerPath,
  GUIDES_DIR,
  guidePath,
  PATHS,
} from './routes';

/**
 * The content loader: the documentation pages are the Markdown files of the repository, read at build time (no
 * copies). Sections:
 *
 *   guides      docs/guides/NN-*.md (guide 10 excluded)   /guides/<slug>/   (the index /guides/ is generated)
 *   developers  docs/developers/*.md                      /developers/<slug>/, README.md is /developers/
 *   changelog   docs/guides/changelog.md                  /changelog/
 *
 * A translation is `<dir>/<lang>/<file>.md` next to the English file (none yet: the guides are translated once a
 * reviewed translation exists, plan decision 37); without one the page shows the English text and says so.
 * `<!-- docs-site:hide:start -->` ... `<!-- docs-site:hide:end -->` hides notes meant for the repository only.
 */

export type Section = 'guides' | 'developers' | 'changelog';

export interface PageSummary {
  section: Section;
  /** File name without `.md` (`19-api-keys`, `errors`, `README`, `changelog`). */
  slug: string;
  /** The page's path without a language prefix. */
  path: string;
  /** The guide's number (guides only). */
  number?: number;
  title: string;
  description: string;
  /** The sidebar group's label key (`groups.<key>`). */
  group: string;
}

export interface Page extends PageSummary {
  html: string;
  toc: TocEntry[];
  ids: string[];
  /** The language of the text shown (English until a translation exists). */
  contentLang: DocsLanguage;
}

/** The name the documents are written with; replaced with the configured one. */
const SOURCE_NAME = 'Asset Tracker';
const GUIDE_FILE = /^(\d{2}-[a-z0-9-]+)\.md$/;
const HIDDEN = /<!--\s*docs-site:hide:start\s*-->[\s\S]*?<!--\s*docs-site:hide:end\s*-->/g;

export function withProductName(text: string): string {
  return text.split(SOURCE_NAME).join(docsConfig.productName);
}

function dirOf(section: Section): string {
  return section === 'developers' ? DEVELOPERS_DIR : GUIDES_DIR;
}

function fileOf(section: Section, slug: string): string {
  return section === 'changelog' ? CHANGELOG_FILE : path.join(dirOf(section), `${slug}.md`);
}

function pathOf(section: Section, slug: string): string {
  if (section === 'guides') return guidePath(slug);
  if (section === 'developers') return developerPath(slug);
  return PATHS.changelog;
}

/** Splits a document into its title (the first `# ` line, without a leading "14. ") and the rest. */
export function splitTitle(source: string): { title: string; body: string } {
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
    .find(
      (p) =>
        p &&
        !p.startsWith('#') &&
        !p.startsWith('|') &&
        !p.startsWith('![') &&
        !p.startsWith('<!--') &&
        !p.startsWith('```') &&
        !p.startsWith('>'),
    );
  return plainText(para ?? '');
}

function groupOf(groups: readonly NavGroup[], slug: string): string {
  return groups.find((g) => g.slugs.includes(slug))?.key ?? '';
}

function readSource(
  section: Section,
  slug: string,
  lang: DocsLanguage,
): { file: string; lang: DocsLanguage } {
  if (lang !== 'en') {
    const base = fileOf(section, slug);
    const translated = path.join(path.dirname(base), lang, path.basename(base));
    if (existsSync(translated)) return { file: translated, lang };
  }
  return { file: fileOf(section, slug), lang: 'en' };
}

function load(section: Section, slug: string, lang: DocsLanguage = 'en') {
  const { file, lang: contentLang } = readSource(section, slug, lang);
  const source = withProductName(readFileSync(file, 'utf8').replace(HIDDEN, ''));
  const { title, body } = splitTitle(source);
  const summary: PageSummary = {
    section,
    slug,
    path: pathOf(section, slug),
    ...(section === 'guides' ? { number: Number(slug.slice(0, 2)) } : {}),
    title,
    description: firstParagraph(body),
    group:
      section === 'guides'
        ? groupOf(GUIDE_GROUPS, slug)
        : section === 'developers'
          ? groupOf(DEVELOPER_GROUPS, slug)
          : '',
  };
  return { summary, body, file, contentLang };
}

/** The public guide files, in number order. */
export function guideSlugs(): string[] {
  return readdirSync(GUIDES_DIR)
    .map((f) => GUIDE_FILE.exec(f)?.[1])
    .filter((s): s is string => !!s && !EXCLUDED_GUIDES.has(s))
    .sort();
}

/** The developer pages (every `.md` of docs/developers). */
export function developerSlugs(): string[] {
  return readdirSync(DEVELOPERS_DIR)
    .filter((f) => /^[A-Za-z0-9-]+\.md$/.test(f))
    .map((f) => f.replace(/\.md$/, ''))
    .sort();
}

/** The pages of a section in sidebar order (the groups' order; a page in no group last). */
export function listPages(section: Section): PageSummary[] {
  if (section === 'changelog') return [load('changelog', 'changelog').summary];
  const slugs = section === 'guides' ? guideSlugs() : developerSlugs();
  const groups = section === 'guides' ? GUIDE_GROUPS : DEVELOPER_GROUPS;
  const order = groups.flatMap((g) => g.slugs);
  const rank = (s: string) => (order.includes(s) ? order.indexOf(s) : order.length);
  return slugs
    .sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
    .map((slug) => load(section, slug).summary);
}

/** One page with its HTML, or null when the section has no such page. */
export function getPage(
  section: Section,
  slug: string,
  lang: DocsLanguage,
  labels: RenderLabels,
): Page | null {
  const slugs =
    section === 'guides'
      ? guideSlugs()
      : section === 'developers'
        ? developerSlugs()
        : ['changelog'];
  if (!slugs.includes(slug)) return null;
  const { summary, body, file, contentLang } = load(section, slug, lang);
  const prefix = localePath(lang, '/').replace(/\/$/, '');
  const rendered = renderMarkdown(body, { sourceFile: file, prefix, labels });
  return { ...summary, ...rendered, contentLang };
}

/** Every page path of the site in one language (the link checker and the sitemap). */
export function allPagePaths(): string[] {
  return [
    PATHS.home,
    PATHS.guides,
    ...listPages('guides').map((p) => p.path),
    ...listPages('developers').map((p) => p.path),
    PATHS.api,
    PATHS.operations,
    PATHS.changelog,
  ];
}
