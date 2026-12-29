import { getTranslator, type SiteLanguage } from '@/i18n';
import { Container, PageHeader } from './ui';

/**
 * A legal page (`privacy` or `terms` of the catalogue): a title, the date of the version, a contents list and numbered
 * sections, each with paragraphs and/or a list. The published texts of 2026-12-29 (F-11): the English text is binding,
 * so every other language shows `legal.bindingNote` under the date.
 */
export function LegalPage({ lang, page }: { lang: SiteLanguage; page: 'privacy' | 'terms' }) {
  const { t, keys, number } = getTranslator(lang);
  const sections = keys(`${page}.sections`).map((id) => {
    const at = `${page}.sections.${id}`;
    return {
      id,
      heading: t(`${at}.heading`),
      paragraphs: keys(`${at}.paragraphs`).map((k) => t(`${at}.paragraphs.${k}`)),
      items: keys(`${at}.items`).map((k) => t(`${at}.items.${k}`)),
    };
  });
  return (
    <>
      <PageHeader title={t(`${page}.title`)} lead={t(`${page}.lead`)}>
        <p className="mt-4 text-sm text-muted" data-testid="legal-updated">
          {t('legal.lastUpdated', { date: t('legal.updatedDate') })}
        </p>
        {lang === 'en' ? null : (
          <p className="mt-2 max-w-2xl text-sm text-muted" data-testid="legal-binding-note">
            {t('legal.bindingNote')}
          </p>
        )}
      </PageHeader>
      <Container className="py-12 sm:py-16">
        <div className="grid gap-10 lg:grid-cols-[16rem_1fr]">
          <nav aria-label={t('legal.contents')} className="lg:sticky lg:top-24 lg:self-start">
            <h2 className="text-sm font-semibold">{t('legal.contents')}</h2>
            <ol className="mt-3 flex flex-col gap-1.5 text-sm">
              {sections.map((section, i) => (
                <li key={section.id}>
                  <a href={`#${section.id}`} className="text-muted hover:text-text">
                    {number(i + 1)}. {section.heading}
                  </a>
                </li>
              ))}
            </ol>
          </nav>
          <div className="prose">
            {sections.map((section, i) => (
              <section key={section.id} id={section.id} aria-labelledby={`${section.id}-h`}>
                <h2 id={`${section.id}-h`} className="!mt-0">
                  {number(i + 1)}. {section.heading}
                </h2>
                {section.paragraphs.map((p) => (
                  <p key={p} className="mt-3">
                    {p}
                  </p>
                ))}
                {section.items.length ? (
                  <ul className="mt-3">
                    {section.items.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                ) : null}
              </section>
            ))}
          </div>
        </div>
      </Container>
    </>
  );
}
