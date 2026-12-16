import Link from 'next/link';
import { appLinks } from '@site/config';
import { Container, PageHeader } from '@/components/ui';
import { getTranslator, type SiteLanguage } from '@/i18n';
import { docsEnabled, guidesHref } from '@/lib/docs-links';
import { listGuides } from '@/lib/guides';
import { pageMetadata } from '@/lib/seo';

export function helpMetadata(lang: SiteLanguage) {
  const { t } = getTranslator(lang);
  const meta = pageMetadata({
    lang,
    path: '/help/',
    title: t('help.metaTitle'),
    description: t('help.metaDescription'),
  });
  // with the documentation site published, /help/ only forwards there (ADR 0013)
  return docsEnabled()
    ? { ...meta, robots: { index: false }, alternates: { canonical: guidesHref(lang) } }
    : meta;
}

/**
 * The page an old /help/ address shows once the guides are on the documentation site: it forwards at once
 * (`<meta http-equiv=refresh>`, which works on any static host; the edge may also answer a 301, ADR 0013) and links
 * there for a browser that does not follow it.
 */
export function MovedToDocs({ lang, href }: { lang: SiteLanguage; href: string }) {
  const { t } = getTranslator(lang);
  return (
    <>
      <meta httpEquiv="refresh" content={`0; url=${href}`} />
      <PageHeader
        eyebrow={t('help.eyebrow')}
        title={t('help.movedTitle')}
        lead={t('help.movedText')}
      >
        <p className="mt-6">
          <a
            href={href}
            className="text-primary-text underline underline-offset-2"
            data-testid="help-moved"
          >
            {t('help.movedLink')}
          </a>
        </p>
      </PageHeader>
    </>
  );
}

/**
 * The list of user guides (docs/guides). The guides are in English for now (plan decision 37: translated after the
 * app): in another language the list is in that language, its links lead to the English guides and say so.
 */
export function HelpView({ lang }: { lang: SiteLanguage }) {
  if (docsEnabled()) return <MovedToDocs lang={lang} href={guidesHref(lang)} />;
  const { t, rich, number, path } = getTranslator(lang);
  const guides = listGuides();
  const english = lang !== 'en';
  return (
    <>
      <PageHeader eyebrow={t('help.eyebrow')} title={t('help.title')} lead={t('help.lead')}>
        {english ? (
          <p className="mt-4 text-sm text-muted" data-testid="guides-english-only">
            {t('help.englishOnly')}
          </p>
        ) : null}
      </PageHeader>
      <Container className="py-12 sm:py-16">
        <ol className="grid gap-4 md:grid-cols-2" data-testid="guide-list">
          {guides.map((guide) => (
            <li key={guide.slug} className="flex">
              <Link
                href={`/help/${guide.slug}/`}
                hrefLang={english ? 'en' : undefined}
                className="flex w-full flex-col rounded-xl border border-border bg-surface p-5 hover:border-primary"
              >
                <span className="text-sm font-medium text-primary-text">
                  {t('help.guideNumber', { number: number(guide.number) })}
                </span>
                <span className="mt-1 text-lg font-semibold" lang={english ? 'en' : undefined}>
                  {guide.title}
                </span>
                <span
                  className="mt-2 line-clamp-3 text-base text-muted"
                  lang={english ? 'en' : undefined}
                >
                  {guide.description}
                </span>
              </Link>
            </li>
          ))}
        </ol>
        <p className="mt-10 text-base text-muted">
          {rich('help.footer', {
            appHelpLink: (
              <a
                href={appLinks.help}
                className="text-primary-text underline underline-offset-2"
                data-testid="help-app-link"
              >
                {t('help.appHelpLink')}
              </a>
            ),
            contactLink: (
              <Link
                href={path('/contact/')}
                className="text-primary-text underline underline-offset-2"
              >
                {t('help.contactLink')}
              </Link>
            ),
          })}
        </p>
      </Container>
    </>
  );
}
