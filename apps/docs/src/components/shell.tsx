import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { docsConfig, outLinks } from '@docs/config';
import { getTranslator, languageDirection, type DocsLanguage } from '@/i18n';
import { THEME_INIT_SCRIPT } from '@/lib/theme';
import { DocsHeader, type HeaderLabels } from './header';
import { LanguageLinks } from './language-menu';
import { LogoMark } from './logo-mark';
import { PageEnhancements } from './page-enhancements';
import '@/app/globals.css';

/** The site-wide metadata of a language (each page adds its own title, description and alternates). */
export function layoutMetadata(lang: DocsLanguage): Metadata {
  const { t } = getTranslator(lang);
  const name = `${docsConfig.productName} ${t('common.docs')}`;
  return {
    metadataBase: new URL(docsConfig.docsUrl),
    title: { default: name, template: `%s | ${name}` },
    description: t('common.tagline'),
    applicationName: name,
  };
}

export const docsViewport: Viewport = {
  colorScheme: 'light dark',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#FFFFFF' },
    { media: '(prefers-color-scheme: dark)', color: '#111827' },
  ],
};

export function headerLabels(lang: DocsLanguage): HeaderLabels {
  const { t } = getTranslator(lang);
  return {
    docs: t('common.docs'),
    sections: {
      guides: t('nav.guides'),
      developers: t('nav.developers'),
      api: t('nav.api'),
      changelog: t('nav.changelog'),
    },
    navLabel: t('nav.label'),
    menuNavLabel: `${t('nav.label')} (${t('nav.menu')})`,
    menu: t('nav.menu'),
    website: t('common.website'),
    language: t('nav.language'),
    theme: {
      label: t('theme.label'),
      system: t('theme.system'),
      light: t('theme.light'),
      dark: t('theme.dark'),
    },
    search: {
      button: t('search.button'),
      shortcut: t('search.shortcut'),
      dialogTitle: t('search.dialogTitle'),
      placeholder: t('search.placeholder'),
      close: t('search.close'),
      loading: t('search.loading'),
      empty: t('search.empty', { query: '{query}' }),
      hint: t('search.hint'),
      unavailable: t('search.unavailable'),
      results: t('search.results'),
    },
  };
}

function DocsFooter({ lang }: { lang: DocsLanguage }) {
  const { t } = getTranslator(lang);
  return (
    <footer className="border-t border-border bg-surface">
      <div className="mx-auto flex max-w-[90rem] flex-col gap-4 px-4 py-8 sm:px-6 md:flex-row md:items-center md:justify-between">
        <div className="flex flex-col gap-2">
          <p className="flex items-center gap-2 font-semibold">
            <LogoMark size={22} />
            {t('footer.copyright')}
          </p>
          <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted">
            <a href={outLinks.site} className="hover:text-text">
              {t('common.website')}
            </a>
            <a href={outLinks.login} className="hover:text-text">
              {t('common.signIn')}
            </a>
            <a href={`mailto:${docsConfig.supportEmail}`} className="hover:text-text">
              {t('footer.support')}
            </a>
          </p>
        </div>
        <LanguageLinks lang={lang} label={t('nav.language')} />
      </div>
    </footer>
  );
}

/**
 * The document of every page in a language: `<html lang dir>` (`rtl` for Arabic), the header with search, theme and
 * language, the footer. Each language's root layout renders it (app/(en)/layout.tsx, app/[lang]/layout.tsx).
 */
export function DocsShell({ lang, children }: { lang: DocsLanguage; children: ReactNode }) {
  const { t } = getTranslator(lang);
  return (
    <html lang={lang} dir={languageDirection(lang)} suppressHydrationWarning>
      {/* eslint-disable-next-line @next/next/no-head-element -- the root layouts' document (app router), not pages/ */}
      <head>
        {/* Applies a forced light/dark choice before first paint (no flash). */}
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
        {/* The operator's logo in place of our mark: empty, or written by scripts/serve-static.mjs (ED-103). */}
        {/* eslint-disable-next-line @next/next/no-css-tags -- its content changes at run time, not at build time */}
        <link rel="stylesheet" href="/brand/brand.css" />
        {/* a build writes the tab icon's link into the finished page (scripts/apply-csp.mjs) */}
        {process.env.NODE_ENV === 'development' ? <link rel="icon" href="/brand/icon.svg" /> : null}
      </head>
      <body className="flex min-h-screen flex-col antialiased">
        <a
          href="#main"
          className="sr-only z-40 rounded-md bg-surface px-4 py-2 font-medium focus:not-sr-only focus:fixed focus:start-4 focus:top-3"
        >
          {t('common.skipToContent')}
        </a>
        <DocsHeader lang={lang} labels={headerLabels(lang)} />
        <main id="main" tabIndex={-1} className="flex-1 outline-none">
          {children}
        </main>
        <DocsFooter lang={lang} />
        <PageEnhancements />
      </body>
    </html>
  );
}
