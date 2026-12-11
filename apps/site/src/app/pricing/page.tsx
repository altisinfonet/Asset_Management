import { Faq } from '@/components/faq';
import { PricingTable } from '@/components/pricing-table';
import { Container, PageHeader } from '@/components/ui';
import { pageMetadata } from '@/lib/seo';

export const metadata = pageMetadata({
  path: '/pricing/',
  title: 'Pricing',
  description:
    'Free, Starter, Pro and Enterprise plans by active assets, with unlimited users and the API on every plan. Prices in rupees before GST.',
});

const POINTS = [
  {
    title: 'Only active assets count',
    text: 'Retired, disposed and archived assets never count towards your plan.',
  },
  {
    title: 'Unlimited users on every plan',
    text: 'Everyone who lends, returns or counts can have their own sign-in.',
  },
  {
    title: 'The API on every plan',
    text: 'The REST API and webhooks are included from Free; only the request rate grows.',
  },
  {
    title: 'No minimum and no add-ons for the basics',
    text: 'Every plan has the whole product: register, labels, phone app, stocktake, loans, repairs, reports and import.',
  },
];

export default function PricingPage() {
  return (
    <>
      <PageHeader
        eyebrow="Pricing"
        title="Simple plans by active assets"
        lead="Start free and move up when you have more devices. Prices are in Indian rupees, before GST."
      />
      <section aria-labelledby="plans-heading" className="py-12 sm:py-16">
        <Container>
          <h2 id="plans-heading" className="sr-only">
            Plans
          </h2>
          <PricingTable />
          <p className="mt-6 text-center text-sm text-muted">
            GST (18 %) is added at checkout. Prices are provisional until the public launch.
            Enterprise limits, storage and terms are agreed with you.
          </p>
        </Container>
      </section>
      <section
        aria-labelledby="included-heading"
        className="border-t border-border bg-surface py-12 sm:py-16"
      >
        <Container>
          <h2 id="included-heading" className="text-2xl font-semibold tracking-tight">
            On every plan
          </h2>
          <ul className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
            {POINTS.map((point) => (
              <li key={point.title}>
                <h3 className="font-semibold">{point.title}</h3>
                <p className="mt-2 text-base text-muted">{point.text}</p>
              </li>
            ))}
          </ul>
        </Container>
      </section>
      <div className="border-t border-border">
        <Faq headingId="pricing-faq" />
      </div>
    </>
  );
}
