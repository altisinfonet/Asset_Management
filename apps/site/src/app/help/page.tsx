import Link from 'next/link';
import { appLinks, siteConfig } from '@site/config';
import { Container, PageHeader } from '@/components/ui';
import { listGuides } from '@/lib/guides';
import { pageMetadata } from '@/lib/seo';

export const metadata = pageMetadata({
  path: '/help/',
  title: 'Help and guides',
  description: `Step-by-step guides for ${siteConfig.productName}: import, labels, loaner days, repairs, stocktake, reports, the API and more.`,
});

export default function HelpPage() {
  const guides = listGuides();
  return (
    <>
      <PageHeader
        eyebrow="Help"
        title="Guides"
        lead={`Step-by-step guides for the people who set up and run ${siteConfig.productName} in a school or a small organisation. No technical knowledge is assumed.`}
      />
      <Container className="py-12 sm:py-16">
        <ol className="grid gap-4 md:grid-cols-2" data-testid="guide-list">
          {guides.map((guide) => (
            <li key={guide.slug} className="flex">
              <Link
                href={`/help/${guide.slug}/`}
                className="flex w-full flex-col rounded-xl border border-border bg-surface p-5 hover:border-primary"
              >
                <span className="text-sm font-medium text-primary-text">Guide {guide.number}</span>
                <span className="mt-1 text-lg font-semibold">{guide.title}</span>
                <span className="mt-2 line-clamp-3 text-base text-muted">{guide.description}</span>
              </Link>
            </li>
          ))}
        </ol>
        <p className="mt-10 text-base text-muted">
          Signed in?{' '}
          <a
            href={appLinks.help}
            className="text-primary-text underline underline-offset-2"
            data-testid="help-app-link"
          >
            Help and support in the app
          </a>{' '}
          links to these guides and lets you write to us. Something unclear?{' '}
          <Link href="/contact/" className="text-primary-text underline underline-offset-2">
            Tell us
          </Link>
          .
        </p>
      </Container>
    </>
  );
}
