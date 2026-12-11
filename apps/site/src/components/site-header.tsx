'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { appLinks, siteConfig } from '@site/config';
import { LogoMark } from './logo-mark';
import { ThemeToggle } from './theme-toggle';
import { buttonClass } from './ui';

export const NAV = [
  { href: '/features/', label: 'Features' },
  { href: '/pricing/', label: 'Pricing' },
  { href: '/security/', label: 'Security' },
  { href: '/help/', label: 'Help' },
  { href: '/contact/', label: 'Contact' },
] as const;

function isCurrent(pathname: string, href: string) {
  const path = pathname.endsWith('/') ? pathname : `${pathname}/`;
  return path === href || (href !== '/' && path.startsWith(href));
}

export function SiteHeader() {
  const pathname = usePathname() ?? '/';
  return (
    <header className="sticky top-0 z-10 border-b border-border bg-surface/95 backdrop-blur supports-[backdrop-filter]:bg-surface/85">
      <div className="mx-auto flex h-16 max-w-6xl items-center gap-4 px-4 sm:px-6">
        <Link
          href="/"
          className="flex items-center gap-2 whitespace-nowrap rounded-md text-md font-semibold"
          data-testid="brand"
        >
          <LogoMark />
          <span>{siteConfig.productName}</span>
        </Link>

        <nav aria-label="Main" className="ml-6 hidden lg:block">
          <ul className="flex items-center gap-1">
            {NAV.map((item) => (
              <li key={item.href}>
                <Link
                  href={item.href}
                  aria-current={isCurrent(pathname, item.href) ? 'page' : undefined}
                  className="rounded-md px-3 py-2 text-base text-muted hover:text-text aria-[current=page]:font-medium aria-[current=page]:text-primary-text"
                >
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>

        <div className="ml-auto flex items-center gap-2">
          <div className="hidden lg:block">
            <ThemeToggle />
          </div>
          <div className="hidden sm:block">
            <a href={appLinks.login} className={buttonClass('ghost')}>
              Sign in
            </a>
          </div>
          <a href={appLinks.signup} className={buttonClass('primary')}>
            Start free
          </a>

          {/* Small screens: the links in a disclosure (no script needed); reset on every page change. */}
          <details key={pathname} className="group relative lg:hidden">
            <summary
              className="flex size-10 cursor-pointer list-none items-center justify-center rounded-md border border-border bg-surface [&::-webkit-details-marker]:hidden"
              aria-label="Menu"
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
            <div className="absolute right-0 top-12 w-64 rounded-xl border border-border bg-surface p-3 shadow-lg">
              <nav aria-label="Main (menu)">
                <ul className="flex flex-col">
                  {NAV.map((item) => (
                    <li key={item.href}>
                      <Link
                        href={item.href}
                        aria-current={isCurrent(pathname, item.href) ? 'page' : undefined}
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
                      Sign in
                    </a>
                  </li>
                </ul>
              </nav>
              <div className="mt-2 border-t border-border px-3 pt-3">
                <ThemeToggle />
              </div>
            </div>
          </details>
        </div>
      </div>
    </header>
  );
}
