import Link from 'next/link';
import { appLinks, siteConfig } from '@site/config';
import { Check, Container, PageHeader, buttonClass } from '@/components/ui';
import { FEATURE_AREAS } from '@/content/features';
import { pageMetadata } from '@/lib/seo';

export const metadata = pageMetadata({
  path: '/features/',
  title: 'Features',
  description: `What ${siteConfig.productName} does: asset register, check-out by scanning, labels, stocktake, loaners, repairs, licences, reports, import, API and webhooks, audit log, roles.`,
});

export default function FeaturesPage() {
  return (
    <>
      <PageHeader
        eyebrow="Features"
        title={`What ${siteConfig.productName} does`}
        lead="Everything on this page is built today. Something missing that you need? Tell us."
      >
        <nav aria-label="Feature areas" className="mt-8">
          <ul className="flex flex-wrap gap-2">
            {FEATURE_AREAS.map((area) => (
              <li key={area.id}>
                <a
                  href={`#${area.id}`}
                  className="inline-block rounded-full border border-border bg-surface px-3 py-1 text-sm hover:border-primary"
                >
                  {area.title}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      </PageHeader>
      <Container className="py-12 sm:py-16">
        <div className="grid gap-6 md:grid-cols-2">
          {FEATURE_AREAS.map((area) => (
            <section
              key={area.id}
              id={area.id}
              aria-labelledby={`${area.id}-title`}
              className="scroll-mt-24 rounded-xl border border-border bg-surface p-6"
            >
              <h2 id={`${area.id}-title`} className="text-xl font-semibold">
                {area.title}
              </h2>
              <p className="mt-2 text-muted">{area.short}</p>
              <ul className="mt-4 flex flex-col gap-2.5 text-base">
                {area.points.map((point) => (
                  <li key={point} className="flex gap-2">
                    <Check />
                    <span>{point}</span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
        <div className="mt-12 flex flex-wrap items-center gap-3">
          <a href={appLinks.signup} className={buttonClass('primary', 'lg')}>
            Start free
          </a>
          <Link href="/help/" className={buttonClass('secondary', 'lg')}>
            Read the guides
          </Link>
        </div>
      </Container>
    </>
  );
}
