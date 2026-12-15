'use client';

import { usePathname } from 'next/navigation';
import {
  LANGUAGE_NAMES,
  pathInLanguage,
  SITE_LANGUAGES,
  type SiteLanguage,
} from '@/i18n/languages';

function useLinks() {
  const pathname = usePathname() ?? '/';
  return SITE_LANGUAGES.map((code) => ({
    code,
    name: LANGUAGE_NAMES[code],
    href: pathInLanguage(pathname, code),
  }));
}

/**
 * The header's language menu: a disclosure (works without script) with the same page in each language. Plain links
 * (not the client router), so the new page loads with its own `<html lang>`.
 */
export function LanguageMenu({ lang, label }: { lang: SiteLanguage; label: string }) {
  const links = useLinks();
  const pathname = usePathname() ?? '/';
  return (
    <details key={pathname} className="group relative" data-testid="language-menu">
      <summary className="flex h-10 cursor-pointer list-none items-center gap-1.5 rounded-md px-2.5 text-base text-muted hover:text-text [&::-webkit-details-marker]:hidden">
        <svg
          viewBox="0 0 20 20"
          width="18"
          height="18"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          aria-hidden="true"
          focusable="false"
        >
          <circle cx="10" cy="10" r="7.5" />
          <path d="M2.5 10h15M10 2.5c2 2.2 3 4.7 3 7.5s-1 5.3-3 7.5M10 2.5C8 4.7 7 7.2 7 10s1 5.3 3 7.5" />
        </svg>
        <span className="sr-only">
          {label}: {LANGUAGE_NAMES[lang]}
        </span>
        <span aria-hidden="true" className="uppercase">
          {lang}
        </span>
      </summary>
      <ul
        className="absolute right-0 top-12 z-20 w-44 rounded-xl border border-border bg-surface p-2 shadow-lg"
        aria-label={label}
      >
        {links.map((link) => (
          <li key={link.code}>
            <a
              href={link.href}
              hrefLang={link.code}
              lang={link.code}
              aria-current={link.code === lang ? 'true' : undefined}
              className="block rounded-md px-3 py-2 text-base hover:bg-sunken aria-[current=true]:font-medium aria-[current=true]:text-primary-text"
            >
              {link.name}
            </a>
          </li>
        ))}
      </ul>
    </details>
  );
}

/** The languages as a row of links (footer, phone menu). */
export function LanguageLinks({ lang, label }: { lang: SiteLanguage; label: string }) {
  const links = useLinks();
  return (
    <nav aria-label={label} data-testid="language-links">
      <ul className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
        {links.map((link) => (
          <li key={link.code}>
            <a
              href={link.href}
              hrefLang={link.code}
              lang={link.code}
              aria-current={link.code === lang ? 'true' : undefined}
              className="text-muted hover:text-text aria-[current=true]:font-medium aria-[current=true]:text-text"
            >
              {link.name}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** Under the header of a machine-translated page: it is still being reviewed; the English page. */
export function BetaNotice({ text, linkText }: { text: string; linkText: string }) {
  const pathname = usePathname() ?? '/';
  return (
    <div
      role="note"
      data-testid="beta-notice"
      className="border-b border-border bg-info-subtle text-info-text"
    >
      <p className="mx-auto max-w-6xl px-4 py-2 text-sm sm:px-6">
        {text}{' '}
        <a
          href={pathInLanguage(pathname, 'en')}
          hrefLang="en"
          lang="en"
          className="font-medium underline underline-offset-2"
        >
          {linkText}
        </a>
      </p>
    </div>
  );
}
