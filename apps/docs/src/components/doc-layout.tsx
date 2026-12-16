import Link from 'next/link';
import type { ReactNode } from 'react';
import { getTranslator, localePath, type DocsLanguage } from '@/i18n';
import { listPages, type Page, type PageSummary, type Section } from '@/lib/content';
import type { TocEntry } from '@/lib/markdown';
import { DEVELOPER_GROUPS, GUIDE_GROUPS } from '@/lib/nav';
import { PATHS } from '@/lib/routes';

interface SidebarItem {
  href: string;
  label: string;
  current: boolean;
  /** A file to download, not a page. */
  download?: boolean;
}

interface SidebarGroup {
  label: string;
  items: SidebarItem[];
}

/** The sidebar of a section: its groups in order, the current page marked. */
export function sidebarGroups(
  section: Section,
  lang: DocsLanguage,
  currentPath: string,
): SidebarGroup[] {
  const { t } = getTranslator(lang);
  const item = (page: PageSummary, label = page.title): SidebarItem => ({
    href: localePath(lang, page.path),
    label,
    current: page.path === currentPath,
  });
  if (section === 'guides') {
    const pages = listPages('guides');
    return GUIDE_GROUPS.map((g) => ({
      label: t(`groups.${g.key}`),
      items: g.slugs
        .map((slug) => pages.find((p) => p.slug === slug))
        .filter((p): p is PageSummary => !!p)
        .map((p) => item(p)),
    }));
  }
  const pages = listPages('developers');
  return DEVELOPER_GROUPS.map((g) => ({
    label: t(`groups.${g.key}`),
    items: [
      ...g.slugs
        .map((slug) => pages.find((p) => p.slug === slug))
        .filter((p): p is PageSummary => !!p)
        .map((p) => item(p, p.slug === 'README' ? t('nav.overview') : p.title)),
      ...(g.key === 'devReference'
        ? [
            {
              href: localePath(lang, PATHS.api),
              label: t('nav.api'),
              current: false,
            },
            { href: PATHS.postman, label: t('developers.postman'), current: false, download: true },
          ]
        : []),
    ],
  }));
}

function SidebarNav({ groups, label }: { groups: SidebarGroup[]; label: string }) {
  return (
    <nav aria-label={label}>
      {groups.map((group) => (
        <div key={group.label} className="mb-5">
          <h2 className="px-2 text-xs font-semibold uppercase tracking-wide text-muted">
            {group.label}
          </h2>
          <ul className="mt-1.5 flex flex-col">
            {group.items.map((item) => (
              <li key={item.href}>
                {item.download ? (
                  <a
                    href={item.href}
                    download
                    className="block rounded-md px-2 py-1.5 text-base text-text hover:bg-sunken"
                  >
                    <span dir="auto">{item.label}</span>
                  </a>
                ) : (
                  <Link
                    href={item.href}
                    aria-current={item.current ? 'page' : undefined}
                    className="block rounded-md px-2 py-1.5 text-base text-text hover:bg-sunken aria-[current=page]:bg-primary-subtle aria-[current=page]:font-medium aria-[current=page]:text-primary-text"
                  >
                    <span dir="auto">{item.label}</span>
                  </Link>
                )}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}

function Toc({ entries, title, id }: { entries: TocEntry[]; title: string; id: string }) {
  return (
    <nav aria-labelledby={id}>
      <h2 id={id} className="text-xs font-semibold uppercase tracking-wide text-muted">
        {title}
      </h2>
      <ul className="mt-2 flex flex-col gap-1 border-s border-border text-sm">
        {entries.map((entry) => (
          <li key={entry.id}>
            <a
              href={`#${entry.id}`}
              className={`block py-0.5 text-muted hover:text-text ${entry.depth === 3 ? 'ps-6' : 'ps-3'}`}
            >
              <span dir="auto">{entry.text}</span>
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** The previous and next page of the section. */
function Pager({
  pages,
  currentPath,
  lang,
}: {
  pages: PageSummary[];
  currentPath: string;
  lang: DocsLanguage;
}) {
  const { t } = getTranslator(lang);
  const index = pages.findIndex((p) => p.path === currentPath);
  if (index < 0) return null;
  const prev = pages[index - 1];
  const next = pages[index + 1];
  const card =
    'flex min-w-0 flex-1 flex-col rounded-xl border border-border bg-surface px-4 py-3 hover:border-primary';
  return (
    <nav
      aria-label={t('pager.label')}
      className="mt-12 flex flex-col gap-3 border-t border-border pt-6 sm:flex-row"
      data-pagefind-ignore
    >
      {prev ? (
        <Link href={localePath(lang, prev.path)} className={card} rel="prev">
          <span className="text-sm text-muted">{t('pager.previous')}</span>
          <span className="font-medium text-primary-text" dir="auto">
            {prev.title}
          </span>
        </Link>
      ) : (
        <span className="hidden flex-1 sm:block" />
      )}
      {next ? (
        <Link
          href={localePath(lang, next.path)}
          className={`${card} sm:items-end sm:text-end`}
          rel="next"
        >
          <span className="text-sm text-muted">{t('pager.next')}</span>
          <span className="font-medium text-primary-text" dir="auto">
            {next.title}
          </span>
        </Link>
      ) : (
        <span className="hidden flex-1 sm:block" />
      )}
    </nav>
  );
}

/** The note on a page whose text is not in the page's language yet (no reviewed translation). */
export function EnglishOnlyNote({ lang, path }: { lang: DocsLanguage; path: string }) {
  const { t } = getTranslator(lang);
  return (
    <p
      role="note"
      className="mb-6 rounded-lg border border-border bg-info-subtle px-4 py-3 text-sm text-info-text"
      data-testid="english-only"
      data-pagefind-ignore
    >
      {t('common.englishOnly')}{' '}
      <a href={path} hrefLang="en" lang="en" className="font-medium underline underline-offset-2">
        {t('common.readInEnglish')}
      </a>
    </p>
  );
}

/**
 * A documentation page: the section's sidebar (a disclosure above the text on small screens), the text with its
 * title, "On this page" (beside the text on wide screens, above it otherwise) and previous / next.
 */
export function DocLayout({
  lang,
  page,
  section,
  eyebrow,
  children,
}: {
  lang: DocsLanguage;
  page: Page;
  /** The sidebar's section (`null`: no sidebar, the changelog). */
  section: 'guides' | 'developers' | null;
  eyebrow?: string;
  children?: ReactNode;
}) {
  const { t } = getTranslator(lang);
  const groups = section ? sidebarGroups(section, lang, page.path) : [];
  const pages = section ? listPages(section) : [];
  const english = page.contentLang !== lang;
  const showToc = page.toc.length > 1;
  return (
    <div
      className={`mx-auto grid max-w-[90rem] grid-cols-1 gap-x-10 px-4 sm:px-6 ${
        section ? 'lg:grid-cols-[15rem_minmax(0,1fr)]' : ''
      } ${showToc ? (section ? 'xl:grid-cols-[15rem_minmax(0,1fr)_13rem]' : 'xl:grid-cols-[minmax(0,1fr)_13rem]') : ''}`}
    >
      {section ? (
        <aside className="sticky top-16 hidden max-h-[calc(100vh-4rem)] overflow-y-auto py-8 lg:block">
          <SidebarNav groups={groups} label={t('nav.sidebar')} />
        </aside>
      ) : null}

      <div className="min-w-0 py-8 sm:py-10">
        {section ? (
          <details
            className="mb-6 rounded-xl border border-border bg-surface lg:hidden"
            data-pagefind-ignore
          >
            <summary className="cursor-pointer px-4 py-3 font-medium">{t('nav.sidebar')}</summary>
            <div className="border-t border-border px-2 pt-3">
              <SidebarNav groups={groups} label={`${t('nav.sidebar')} (${t('nav.menu')})`} />
            </div>
          </details>
        ) : null}
        {english ? <EnglishOnlyNote lang={lang} path={page.path} /> : null}
        <article data-pagefind-body className="max-w-[75ch]">
          {eyebrow ? (
            <p className="text-sm font-semibold text-primary-text" data-pagefind-ignore>
              {eyebrow}
            </p>
          ) : null}
          <h1
            className="mt-1 text-3xl font-semibold tracking-tight sm:text-4xl"
            lang={english ? 'en' : undefined}
            dir={english ? 'ltr' : undefined}
          >
            {page.title}
          </h1>
          {showToc ? (
            <details
              className="mt-6 rounded-xl border border-border bg-surface px-4 py-3 xl:hidden"
              data-pagefind-ignore
            >
              <summary className="cursor-pointer font-medium">{t('toc.title')}</summary>
              <div className="mt-3">
                <Toc entries={page.toc} title={t('toc.title')} id="toc-inline" />
              </div>
            </details>
          ) : null}
          <div
            className="prose mt-6"
            lang={english ? 'en' : undefined}
            dir={english ? 'ltr' : undefined}
            data-testid="doc-body"
            dangerouslySetInnerHTML={{ __html: page.html }}
          />
          {children}
        </article>
        {section ? <Pager pages={pages} currentPath={page.path} lang={lang} /> : null}
      </div>

      {showToc ? (
        <aside
          className="sticky top-16 hidden max-h-[calc(100vh-4rem)] overflow-y-auto py-10 xl:block"
          data-pagefind-ignore
        >
          <Toc entries={page.toc} title={t('toc.title')} id="toc-side" />
        </aside>
      ) : null}
    </div>
  );
}
