import type { Metadata } from 'next';
import Link from 'next/link';
import { siteConfig } from '@site/config';
import { Container, buttonClass } from '@/components/ui';
import { getTranslator, LANGUAGE_NAMES, localePath, PREFIXED_LANGUAGES } from '@/i18n';
import { guidesHref } from '@/lib/docs-links';
import { THEME_INIT_SCRIPT } from '@/lib/theme';
import './globals.css';

/**
 * The 404 page of every URL the site does not have (`out/404.html`, served by the static host). The site has one
 * root layout per language (app/(en), app/[lang]), so the 404 is its own document (Next.js `global-not-found`): in
 * English, with a link to the home page of each other language.
 */
const { t } = getTranslator('en');

export const metadata: Metadata = {
  title: `${t('notFound.title')} | ${siteConfig.productName}`,
  robots: { index: false },
};

export default function GlobalNotFound() {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="flex min-h-screen flex-col antialiased">
        <main id="main" className="flex-1">
          <Container className="flex flex-col items-start py-24">
            <p className="text-sm font-semibold uppercase tracking-wide text-primary-text">404</p>
            <h1
              className="mt-2 text-3xl font-semibold tracking-tight sm:text-4xl"
              data-testid="not-found"
            >
              {t('notFound.title')}
            </h1>
            <p className="mt-4 max-w-xl text-lg text-muted">{t('notFound.text')}</p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link href="/" className={buttonClass('primary')}>
                {t('notFound.home')}
              </Link>
              <Link href={guidesHref('en')} className={buttonClass('secondary')}>
                {t('common.openGuides')}
              </Link>
            </div>
            <ul className="mt-8 flex flex-wrap gap-4 text-sm">
              {PREFIXED_LANGUAGES.map((lang) => (
                <li key={lang}>
                  <a
                    href={localePath(lang, '/')}
                    hrefLang={lang}
                    lang={lang}
                    className="text-primary-text underline underline-offset-2"
                  >
                    {LANGUAGE_NAMES[lang]}
                  </a>
                </li>
              ))}
            </ul>
          </Container>
        </main>
      </body>
    </html>
  );
}
