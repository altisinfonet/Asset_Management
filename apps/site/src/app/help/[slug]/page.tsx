import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Container } from '@/components/ui';
import { getGuide, listGuides } from '@/lib/guides';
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
  return pageMetadata({
    path: `/help/${slug}/`,
    title: guide.title,
    description: guide.description,
  });
}

export default async function GuidePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const guide = getGuide(slug);
  if (!guide) notFound();
  const guides = listGuides();
  const index = guides.findIndex((g) => g.slug === slug);
  const prev = guides[index - 1];
  const next = guides[index + 1];
  return (
    <Container className="py-10 sm:py-14">
      <nav aria-label="Breadcrumb" className="text-sm text-muted">
        <Link href="/help/" className="text-primary-text underline underline-offset-2">
          Help
        </Link>{' '}
        / Guide {guide.number}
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
        aria-label="More guides"
        className="mt-12 flex max-w-[72ch] flex-wrap justify-between gap-4 border-t border-border pt-6 text-base"
      >
        {prev ? (
          <Link
            href={`/help/${prev.slug}/`}
            className="text-primary-text underline underline-offset-2"
          >
            Previous: {prev.title}
          </Link>
        ) : (
          <span />
        )}
        {next ? (
          <Link
            href={`/help/${next.slug}/`}
            className="text-primary-text underline underline-offset-2"
          >
            Next: {next.title}
          </Link>
        ) : null}
      </nav>
    </Container>
  );
}
