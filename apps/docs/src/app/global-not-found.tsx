import type { Metadata } from 'next';
import Link from 'next/link';
import { docsConfig } from '@docs/config';
import { getTranslator, LANGUAGE_NAMES, localePath, PREFIXED_LANGUAGES } from '@/i18n';
import { THEME_INIT_SCRIPT } from '@/lib/theme';
import { PATHS } from '@/lib/routes';
import './globals.css';

/**
 * The 404 page of every URL the site does not have (`out/404.html`, served by the static host). The site has one
 * root layout per language (app/(en), app/[lang]), so the 404 is its own document (Next.js `global-not-found`): in
 * English, with links to the sections and to the home page of each other language.
 */
const { t } = getTranslator('en');

export const metadata: Metadata = {
  title: `${t('notFound.title')} | ${docsConfig.productName} ${t('common.docs')}`,
  robots: { index: false },
};

const link = 'text-primary-text underline underline-offset-2';

export default function GlobalNotFound() {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="flex min-h-screen flex-col antialiased">
        <main id="main" className="flex-1">
          <div className="mx-auto flex max-w-6xl flex-col items-start px-4 py-24 sm:px-6">
            <p className="text-sm font-semibold uppercase tracking-wide text-primary-text">404</p>
            <h1
              className="mt-2 text-3xl font-semibold tracking-tight sm:text-4xl"
              data-testid="not-found"
            >
              {t('notFound.title')}
            </h1>
            <p className="mt-4 max-w-xl text-lg text-muted">{t('notFound.text')}</p>
            <Link
              href="/"
              className="mt-8 inline-flex h-10 items-center rounded-lg bg-primary px-4 text-base font-medium text-primary-on hover:bg-primary-hover"
            >
              {t('notFound.home')}
            </Link>
            <ul className="mt-8 flex flex-wrap gap-x-6 gap-y-2 text-base">
              <li>
                <Link href={PATHS.guides} className={link}>
                  {t('nav.guides')}
                </Link>
              </li>
              <li>
                <Link href={PATHS.developers} className={link}>
                  {t('nav.developers')}
                </Link>
              </li>
              <li>
                <Link href={PATHS.api} className={link}>
                  {t('nav.api')}
                </Link>
              </li>
              <li>
                <Link href={PATHS.changelog} className={link}>
                  {t('nav.changelog')}
                </Link>
              </li>
            </ul>
            <ul className="mt-6 flex flex-wrap gap-4 text-sm">
              {PREFIXED_LANGUAGES.map((lang) => (
                <li key={lang}>
                  <a href={localePath(lang, '/')} hrefLang={lang} lang={lang} className={link}>
                    {LANGUAGE_NAMES[lang]}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        </main>
      </body>
    </html>
  );
}
