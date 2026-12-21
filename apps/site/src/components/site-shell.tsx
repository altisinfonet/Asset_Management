import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { siteConfig, siteUrl } from '@site/config';
import { BETA_LANGUAGES, getTranslator, languageDirection, type SiteLanguage } from '@/i18n';
import { THEME_INIT_SCRIPT } from '@/lib/theme';
import { BetaNotice } from './language-switcher';
import { SiteFooter } from './site-footer';
import { SiteHeader, type HeaderLabels } from './site-header';
import '@/app/globals.css';

/** The site-wide metadata of a language (each page adds its own title, description and alternates). */
export function layoutMetadata(lang: SiteLanguage): Metadata {
  return {
    metadataBase: new URL(siteUrl),
    title: { default: siteConfig.productName, template: `%s | ${siteConfig.productName}` },
    description: getTranslator(lang).t('common.tagline'),
    applicationName: siteConfig.productName,
  };
}

export const siteViewport: Viewport = {
  colorScheme: 'light dark',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#F1F5F9' },
    { media: '(prefers-color-scheme: dark)', color: '#0B1120' },
  ],
};

export function headerLabels(lang: SiteLanguage): HeaderLabels {
  const { t } = getTranslator(lang);
  return {
    nav: {
      features: t('header.features'),
      pricing: t('header.pricing'),
      security: t('header.security'),
      help: t('header.help'),
      contact: t('header.contact'),
    },
    docs: t('header.docs'),
    navLabel: t('header.navLabel'),
    menuNavLabel: t('header.menuNavLabel'),
    menu: t('header.menu'),
    signIn: t('common.signIn'),
    startFree: t('common.startFree'),
    language: t('language.label'),
    theme: {
      label: t('theme.label'),
      system: t('theme.system'),
      light: t('theme.light'),
      dark: t('theme.dark'),
    },
  };
}

/**
 * The document of every page in a language: `<html lang dir>` (`rtl` for Arabic), the header with the language menu, the review notice of a
 * machine translation, the footer. Each language's root layout renders it (app/(en)/layout.tsx, app/[lang]/layout.tsx).
 */
export function SiteShell({ lang, children }: { lang: SiteLanguage; children: ReactNode }) {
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
          className="sr-only z-20 rounded-md bg-surface px-4 py-2 font-medium focus:not-sr-only focus:fixed focus:start-4 focus:top-3"
        >
          {t('common.skipToContent')}
        </a>
        <SiteHeader lang={lang} labels={headerLabels(lang)} />
        {BETA_LANGUAGES.includes(lang) ? (
          <BetaNotice text={t('language.beta')} linkText={t('language.readInEnglish')} />
        ) : null}
        <main id="main" tabIndex={-1} className="flex-1 outline-none">
          {children}
        </main>
        <SiteFooter lang={lang} />
      </body>
    </html>
  );
}
