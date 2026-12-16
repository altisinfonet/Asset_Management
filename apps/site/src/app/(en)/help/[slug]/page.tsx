import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Container } from '@/components/ui';
import { getTranslator } from '@/i18n';
import { docsEnabled, guideHref } from '@/lib/docs-links';
import { getGuide, listGuides } from '@/lib/guides';
import { MovedToDocs } from '@/views/help';
import { pageMetadata } from '@/lib/seo';

/** One page per public guide, rendered at build time; any other slug is a 404. */
export const dynamicParams = false;

export function generateStaticParams() {
  return listGuides().map((guide) => ({ slug: guide.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const guide = getGuide(slug);
  if (!guide) return {};
  if (docsEnabled())
    return {
      title: guide.title,
      robots: { index: false },
      alternates: { canonical: guideHref(slug) },
    };
  return pageMetadata({
    path: `/help/${slug}/`,
    title: guide.title,
    description: guide.description,
    // the guides are English only for now (plan decision 37: translated after the app)
    languages: ['en'],
  });
}

export default async function GuidePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const guide = getGuide(slug);
  if (!guide) notFound();
  // the guide is on the documentation site now (same file name): this old address forwards there
  if (docsEnabled()) return <MovedToDocs lang="en" href={guideHref(slug)} />;
  const guides = listGuides();
  const index = guides.findIndex((g) => g.slug === slug);
  const prev = guides[index - 1];
  const next = guides[index + 1];
  const { t } = getTranslator('en');
  return (
    <Container className="py-10 sm:py-14">
      <nav aria-label={t('help.breadcrumb')} className="text-sm text-muted">
        <Link href="/help/" className="text-primary-text underline underline-offset-2">
          {t('help.eyebrow')}
        </Link>{' '}
        / {t('help.guideNumber', { number: guide.number })}
      </nav>
      <article className="mt-4">
        <h1 className="max-w-[72ch] text-3xl font-semibold tracking-tight sm:text-4xl">
          {guide.title}
        </h1>
        <div
          className="prose mt-6"
          data-testid="guide-body"
          dangerouslySetInnerHTML={{ __html: guide.html }}
        />
      </article>
      <nav
        aria-label={t('help.moreGuides')}
        className="mt-12 flex max-w-[72ch] flex-wrap justify-between gap-4 border-t border-border pt-6 text-base"
      >
        {prev ? (
          <Link
            href={`/help/${prev.slug}/`}
            className="text-primary-text underline underline-offset-2"
          >
            {t('help.previous', { title: prev.title })}
          </Link>
        ) : (
          <span />
        )}
        {next ? (
          <Link
            href={`/help/${next.slug}/`}
            className="text-primary-text underline underline-offset-2"
          >
            {t('help.next', { title: next.title })}
          </Link>
        ) : null}
      </nav>
    </Container>
  );
}
