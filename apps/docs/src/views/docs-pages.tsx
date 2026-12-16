import Link from 'next/link';
import { notFound } from 'next/navigation';
import { DocLayout, EnglishOnlyNote } from '@/components/doc-layout';
import { getTranslator, type DocsLanguage } from '@/i18n';
import { getPage, listPages, type Section } from '@/lib/content';
import { GUIDE_GROUPS, POPULAR_GUIDES } from '@/lib/nav';
import { PATHS } from '@/lib/routes';
import { pageMetadata, renderLabels } from '@/lib/seo';

/**
 * The pages of the documentation site, shared by the English routes (app/(en)) and the other languages
 * (app/[lang]). Each `...Metadata` function is the page's `generateMetadata`.
 */

function loadPage(section: Section, slug: string, lang: DocsLanguage) {
  const page = getPage(section, slug, lang, renderLabels(lang));
  if (!page) notFound();
  return page;
}

// ------------------------------------------------------------------------------------------------ home

export function homeMetadata(lang: DocsLanguage) {
  const { t } = getTranslator(lang);
  return pageMetadata({
    lang,
    path: '/',
    title: null,
    description: t('common.tagline'),
    translated: true,
  });
}

const ICONS = {
  guides: 'M4 4.5A1.5 1.5 0 0 1 5.5 3H15v12H5.5A1.5 1.5 0 0 0 4 16.5zm0 12A1.5 1.5 0 0 0 5.5 18H15',
  developers: 'M7 6 3 10l4 4M13 6l4 4-4 4',
  api: 'M4 5h12M4 10h12M4 15h7',
  changelog: 'M10 5v5l3 2M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0z',
} as const;

export function HomeView({ lang }: { lang: DocsLanguage }) {
  const { t, path } = getTranslator(lang);
  const guides = listPages('guides');
  const cards = [
    { key: 'guides', href: PATHS.guides, title: t('nav.guides'), text: t('home.guidesText') },
    {
      key: 'developers',
      href: PATHS.developers,
      title: t('nav.developers'),
      text: t('home.developersText'),
    },
    { key: 'api', href: PATHS.api, title: t('nav.api'), text: t('home.apiText') },
    {
      key: 'changelog',
      href: PATHS.changelog,
      title: t('nav.changelog'),
      text: t('home.changelogText'),
    },
  ] as const;
  return (
    <>
      <div className="hero-glow border-b border-border">
        <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6 sm:py-16">
          <h1 className="max-w-3xl text-3xl font-semibold tracking-tight sm:text-4xl">
            {t('home.title')}
          </h1>
          <p className="mt-4 max-w-2xl text-lg text-muted">{t('home.lead')}</p>
          <p className="mt-4 text-sm text-muted">{t('search.shortcut')}</p>
        </div>
      </div>
      <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6 sm:py-14" data-pagefind-ignore>
        <ul className="grid gap-4 sm:grid-cols-2" data-testid="home-sections">
          {cards.map((card) => (
            <li key={card.key} className="flex">
              <Link
                href={path(card.href)}
                className="flex w-full gap-4 rounded-xl border border-border bg-surface p-5 hover:border-primary"
              >
                <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary-subtle text-primary-text">
                  <svg
                    viewBox="0 0 20 20"
                    width="20"
                    height="20"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.7"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                    focusable="false"
                  >
                    <path d={ICONS[card.key]} />
                  </svg>
                </span>
                <span className="flex flex-col">
                  <span className="text-lg font-semibold">{card.title}</span>
                  <span className="mt-1 text-base text-muted">{card.text}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
        <h2 className="mt-12 text-xl font-semibold">{t('home.popular')}</h2>
        <ul className="mt-4 grid gap-3 sm:grid-cols-2">
          {POPULAR_GUIDES.map((slug) => guides.find((g) => g.slug === slug))
            .filter((g) => !!g)
            .map((guide) => (
              <li key={guide.slug}>
                <Link
                  href={path(guide.path)}
                  className="block rounded-lg border border-border bg-surface px-4 py-3 hover:border-primary"
                >
                  <span className="text-sm text-muted">
                    {t('guides.number', { number: guide.number ?? 0 })}
                  </span>
                  <span
                    className="block font-medium text-primary-text"
                    lang={lang === 'en' ? undefined : 'en'}
                    dir="auto"
                  >
                    {guide.title}
                  </span>
                </Link>
              </li>
            ))}
        </ul>
      </div>
    </>
  );
}

// ------------------------------------------------------------------------------------------------ guides

export function guidesIndexMetadata(lang: DocsLanguage) {
  const { t } = getTranslator(lang);
  return pageMetadata({
    lang,
    path: PATHS.guides,
    title: t('guides.title'),
    description: t('guides.lead'),
    translated: true,
  });
}

/** The guide list, by topic (the sidebar's groups), with each guide's first paragraph. */
export function GuidesIndexView({ lang }: { lang: DocsLanguage }) {
  const { t, path } = getTranslator(lang);
  const pages = listPages('guides');
  const english = lang !== 'en';
  return (
    <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6 sm:py-14">
      <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">{t('guides.title')}</h1>
      <p className="mt-4 max-w-2xl text-lg text-muted">{t('guides.lead')}</p>
      {english ? (
        <div className="mt-6">
          <EnglishOnlyNote lang={lang} path={PATHS.guides} />
        </div>
      ) : null}
      <div className="mt-8 flex flex-col gap-10" data-testid="guide-groups">
        {GUIDE_GROUPS.map((group) => (
          <section key={group.key} aria-labelledby={`group-${group.key}`}>
            <h2 id={`group-${group.key}`} className="text-xl font-semibold">
              {t(`groups.${group.key}`)}
            </h2>
            <ul className="mt-4 grid gap-4 md:grid-cols-2">
              {group.slugs
                .map((slug) => pages.find((p) => p.slug === slug))
                .filter((p) => !!p)
                .map((guide) => (
                  <li key={guide.slug} className="flex">
                    <Link
                      href={path(guide.path)}
                      className="flex w-full flex-col rounded-xl border border-border bg-surface p-5 hover:border-primary"
                    >
                      <span className="text-sm font-medium text-primary-text">
                        {t('guides.number', { number: guide.number ?? 0 })}
                      </span>
                      <span
                        className="mt-1 text-lg font-semibold"
                        lang={english ? 'en' : undefined}
                        dir="auto"
                      >
                        {guide.title}
                      </span>
                      <span
                        className="mt-2 line-clamp-3 text-base text-muted"
                        lang={english ? 'en' : undefined}
                        dir="auto"
                      >
                        {guide.description}
                      </span>
                    </Link>
                  </li>
                ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}

export function guideMetadata(lang: DocsLanguage, slug: string) {
  const page = getPage('guides', slug, lang, renderLabels(lang));
  if (!page) return {};
  return pageMetadata({
    lang,
    path: page.path,
    title: page.title,
    description: page.description,
    translated: page.contentLang === lang,
  });
}

export function GuideView({ lang, slug }: { lang: DocsLanguage; slug: string }) {
  const { t } = getTranslator(lang);
  const page = loadPage('guides', slug, lang);
  return (
    <DocLayout
      lang={lang}
      page={page}
      section="guides"
      eyebrow={t('guides.number', { number: page.number ?? 0 })}
    />
  );
}

// ------------------------------------------------------------------------------------------------ developers

export function developerMetadata(lang: DocsLanguage, slug: string) {
  const page = getPage('developers', slug, lang, renderLabels(lang));
  if (!page) return {};
  return pageMetadata({
    lang,
    path: page.path,
    title: page.title,
    description: page.description,
    translated: page.contentLang === lang,
  });
}

export function DeveloperView({ lang, slug }: { lang: DocsLanguage; slug: string }) {
  const { t } = getTranslator(lang);
  const page = loadPage('developers', slug, lang);
  return (
    <DocLayout lang={lang} page={page} section="developers" eyebrow={t('nav.developers')}>
      {slug === 'README' ? <PostmanCard lang={lang} /> : null}
    </DocLayout>
  );
}

/** The Postman collection to download (the developer docs' home). */
function PostmanCard({ lang }: { lang: DocsLanguage }) {
  const { t } = getTranslator(lang);
  return (
    <section
      aria-labelledby="postman-card"
      className="mt-10 flex flex-col gap-3 rounded-xl border border-border bg-surface p-5 sm:flex-row sm:items-center"
    >
      <div className="flex-1">
        <h2 id="postman-card" className="text-lg font-semibold">
          {t('developers.postman')}
        </h2>
        <p className="mt-1 text-base text-muted">{t('developers.postmanText')}</p>
      </div>
      <a
        href={PATHS.postman}
        download
        className="inline-flex h-10 items-center justify-center rounded-lg bg-primary px-4 text-base font-medium text-primary-on hover:bg-primary-hover"
        data-testid="postman-download"
      >
        {t('developers.download')}
      </a>
    </section>
  );
}

/** Every developer page slug (`README` is the section's home, `/developers/`). */
export function developerSlugsForRoutes(): string[] {
  return listPages('developers')
    .map((p) => p.slug)
    .filter((s) => s !== 'README');
}

// ------------------------------------------------------------------------------------------------ changelog

export function changelogMetadata(lang: DocsLanguage) {
  const page = getPage('changelog', 'changelog', lang, renderLabels(lang));
  if (!page) return {};
  return pageMetadata({
    lang,
    path: PATHS.changelog,
    title: page.title,
    description: page.description,
    translated: page.contentLang === lang,
  });
}

export function ChangelogView({ lang }: { lang: DocsLanguage }) {
  const { t, path } = getTranslator(lang);
  const page = loadPage('changelog', 'changelog', lang);
  return (
    <DocLayout lang={lang} page={page} section={null}>
      <p className="mt-10 border-t border-border pt-6 text-base text-muted">
        <Link
          href={path('/developers/changelog/')}
          className="text-primary-text underline underline-offset-2"
        >
          {t('changelog.developers')}
        </Link>
      </p>
    </DocLayout>
  );
}
