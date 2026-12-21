'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { appLinks, siteConfig } from '@site/config';
import { localePath, splitLocalePath, type SiteLanguage } from '@/i18n/languages';
import { docsEnabled, guidesHref } from '@/lib/docs-links';
import { LanguageLinks, LanguageMenu } from './language-switcher';
import { LogoMark } from './logo-mark';
import { ThemeToggle, type ThemeLabels } from './theme-toggle';
import { buttonClass } from './ui';

/** The main navigation, paths without the language prefix. */
export const NAV = [
  { href: '/features/', key: 'features' },
  { href: '/pricing/', key: 'pricing' },
  { href: '/security/', key: 'security' },
  { href: '/help/', key: 'help' },
  { href: '/contact/', key: 'contact' },
] as const;

/** The header's texts in the page's language (built on the server: the catalogues stay there). */
export interface HeaderLabels {
  nav: Record<(typeof NAV)[number]['key'], string>;
  /** The guides' link when they are on the documentation site (`docsUrl`): "Docs" instead of "Help". */
  docs: string;
  navLabel: string;
  menuNavLabel: string;
  menu: string;
  signIn: string;
  startFree: string;
  language: string;
  theme: ThemeLabels;
}

function isCurrent(pathname: string, href: string) {
  const [, rest] = splitLocalePath(pathname);
  const path = rest.endsWith('/') ? rest : `${rest}/`;
  return path === href || (href !== '/' && path.startsWith(href));
}

export function SiteHeader({ lang, labels }: { lang: SiteLanguage; labels: HeaderLabels }) {
  const pathname = usePathname() ?? '/';
  const docs = docsEnabled();
  const nav = NAV.map((item) =>
    item.key === 'help' && docs
      ? { href: guidesHref(lang), current: false, label: labels.docs }
      : {
          href: localePath(lang, item.href),
          current: isCurrent(pathname, item.href),
          label: labels.nav[item.key],
        },
  );
  return (
    <header className="sticky top-0 z-10 border-b border-border bg-surface/95 backdrop-blur supports-[backdrop-filter]:bg-surface/85">
      <div className="mx-auto flex h-16 max-w-6xl items-center gap-4 px-4 sm:px-6">
        <Link
          href={localePath(lang, '/')}
          className="flex shrink-0 items-center gap-2 whitespace-nowrap rounded-md text-md font-semibold"
          data-testid="brand"
        >
          <LogoMark />
          <span>{siteConfig.productName}</span>
        </Link>

        <nav aria-label={labels.navLabel} className="ms-6 hidden lg:block">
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
          <div className="hidden lg:block">
            <ThemeToggle labels={labels.theme} />
          </div>
          <div className="hidden sm:block">
            <LanguageMenu lang={lang} label={labels.language} />
          </div>
          <div className="hidden sm:block">
            <a href={appLinks.login} className={buttonClass('ghost')}>
              {labels.signIn}
            </a>
          </div>
          {/* on a phone a longer text (Commencer gratuitement) takes two lines: the name stays next to the logo */}
          <a
            href={appLinks.signup}
            className={`${buttonClass('primary')} max-[479px]:px-3 max-[479px]:text-center max-[479px]:leading-tight max-[479px]:whitespace-normal`}
          >
            {labels.startFree}
          </a>

          {/* Small screens: the links in a disclosure (no script needed); reset on every page change. */}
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
            <div className="absolute end-0 top-12 w-64 rounded-xl border border-border bg-surface p-3 shadow-lg">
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
                  <li className="sm:hidden">
                    <a
                      href={appLinks.login}
                      className="block rounded-md px-3 py-2.5 text-md hover:bg-sunken"
                    >
                      {labels.signIn}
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
