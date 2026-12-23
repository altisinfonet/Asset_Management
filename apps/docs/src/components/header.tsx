'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { docsConfig, outLinks } from '@docs/config';
import { localePath, splitLocalePath, type DocsLanguage } from '@/i18n/languages';
import { LanguageLinks, LanguageMenu } from './language-menu';
import { LogoMark } from './logo-mark';
import { Search, type SearchLabels } from './search';
import { ThemeToggle, type ThemeLabels } from './theme-toggle';

/** The sections, paths without the language prefix. */
export const SECTIONS = [
  { href: '/guides/', key: 'guides' },
  { href: '/developers/', key: 'developers' },
  { href: '/api/', key: 'api' },
  { href: '/changelog/', key: 'changelog' },
] as const;

/**
 * Sections kept out of the header for now (founder 2026-12-23: the Changelog link shows again later). The page itself
 * stays at /changelog/; to show the link again, empty this set.
 */
const HIDDEN_SECTIONS: ReadonlySet<(typeof SECTIONS)[number]['key']> = new Set(['changelog']);

/** The header's texts in the page's language (built on the server: the catalogues stay there). */
export interface HeaderLabels {
  docs: string;
  sections: Record<(typeof SECTIONS)[number]['key'], string>;
  navLabel: string;
  menuNavLabel: string;
  menu: string;
  website: string;
  language: string;
  theme: ThemeLabels;
  search: SearchLabels;
}

function isCurrent(pathname: string, href: string) {
  const [, rest] = splitLocalePath(pathname);
  const path = rest.endsWith('/') ? rest : `${rest}/`;
  return path.startsWith(href);
}

export function DocsHeader({ lang, labels }: { lang: DocsLanguage; labels: HeaderLabels }) {
  const pathname = usePathname() ?? '/';
  const nav = SECTIONS.filter((item) => !HIDDEN_SECTIONS.has(item.key)).map((item) => ({
    href: localePath(lang, item.href),
    current: isCurrent(pathname, item.href),
    label: labels.sections[item.key],
  }));
  return (
    <header
      data-docs-header
      className="sticky top-0 z-20 border-b border-border bg-surface/95 backdrop-blur supports-[backdrop-filter]:bg-surface/85"
    >
      <div className="mx-auto flex h-16 max-w-[90rem] items-center gap-3 px-4 sm:px-6">
        {/* where the three do not fit beside each other (a wide logo on a phone), the last one, "Docs", is left out */}
        <Link
          href={localePath(lang, '/')}
          className="flex h-8 min-w-0 flex-wrap content-start items-center gap-x-2 gap-y-4 overflow-hidden whitespace-nowrap text-md font-semibold"
          data-testid="brand"
        >
          <LogoMark />
          <span className="leading-8">{docsConfig.productName}</span>
          <span className="rounded-md bg-primary-subtle px-1.5 py-0.5 text-sm font-medium text-primary-text">
            {labels.docs}
          </span>
        </Link>

        <nav aria-label={labels.navLabel} className="ms-4 hidden lg:block">
          <ul className="flex items-center gap-1">
            {nav.map((item) => (
              <li key={item.href}>
                <Link
                  href={item.href}
                  aria-current={item.current ? 'page' : undefined}
                  className="whitespace-nowrap rounded-md px-3 py-2 text-base text-muted hover:text-text aria-[current=page]:font-medium aria-[current=page]:text-primary-text"
                >
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>

        <div className="ms-auto flex items-center gap-2">
          <Search labels={labels.search} />
          <div className="hidden lg:block">
            <ThemeToggle labels={labels.theme} />
          </div>
          <div className="hidden sm:block">
            <LanguageMenu lang={lang} label={labels.language} />
          </div>
          <a
            href={outLinks.site}
            className="hidden whitespace-nowrap rounded-md px-2 py-2 text-base text-muted hover:text-text xl:block"
          >
            {labels.website}
          </a>

          {/* Small screens: the sections in a disclosure (no script needed); reset on every page change. */}
          <details key={pathname} className="group relative lg:hidden">
            <summary
              className="flex size-10 cursor-pointer list-none items-center justify-center rounded-md border border-border bg-surface [&::-webkit-details-marker]:hidden"
              aria-label={labels.menu}
            >
              <svg
                viewBox="0 0 20 20"
                width="20"
                height="20"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                aria-hidden="true"
                focusable="false"
              >
                <path d="M3 6h14M3 10h14M3 14h14" className="group-open:hidden" />
                <path d="M5 5l10 10M15 5L5 15" className="hidden group-open:block" />
              </svg>
            </summary>
            <div className="absolute end-0 top-12 z-30 w-64 rounded-xl border border-border bg-surface p-3 shadow-lg">
              <nav aria-label={labels.menuNavLabel}>
                <ul className="flex flex-col">
                  {nav.map((item) => (
                    <li key={item.href}>
                      <Link
                        href={item.href}
                        aria-current={item.current ? 'page' : undefined}
                        className="block rounded-md px-3 py-2.5 text-md hover:bg-sunken aria-[current=page]:font-medium aria-[current=page]:text-primary-text"
                      >
                        {item.label}
                      </Link>
                    </li>
                  ))}
                  <li>
                    <a
                      href={outLinks.site}
                      className="block rounded-md px-3 py-2.5 text-md hover:bg-sunken"
                    >
                      {labels.website}
                    </a>
                  </li>
                </ul>
              </nav>
              <div className="mt-2 border-t border-border px-3 pt-3">
                <ThemeToggle labels={labels.theme} />
              </div>
              <div className="mt-3 border-t border-border px-3 pt-3 sm:hidden">
                <LanguageLinks lang={lang} label={labels.language} />
              </div>
            </div>
          </details>
        </div>
      </div>
    </header>
  );
}
