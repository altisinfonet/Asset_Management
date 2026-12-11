import Link from 'next/link';
import { appLinks, siteConfig } from '@site/config';
import { Container, PageHeader, buttonClass } from '@/components/ui';
import { pageMetadata } from '@/lib/seo';

export const metadata = pageMetadata({
  path: '/contact/',
  title: 'Contact',
  description: `Write to the ${siteConfig.productName} team: questions, demos, Enterprise plans and support.`,
});

export default function ContactPage() {
  const { supportEmail, companyName, contactAddress } = siteConfig;
  return (
    <>
      <PageHeader
        eyebrow="Contact"
        title="Talk to us"
        lead="Questions before you start, a demo for your team, an Enterprise plan or help with your account: we read every message."
      />
      <Container className="py-12 sm:py-16">
        <div className="grid gap-6 md:grid-cols-3">
          <section
            aria-labelledby="contact-email"
            className="rounded-xl border border-border bg-surface p-6"
          >
            <h2 id="contact-email" className="text-lg font-semibold">
              Email
            </h2>
            <p className="mt-2 text-muted">For questions, demos, Enterprise plans and billing.</p>
            <p className="mt-4">
              <a
                href={`mailto:${supportEmail}`}
                className="font-medium text-primary-text underline underline-offset-2"
                data-testid="support-email"
              >
                {supportEmail}
              </a>
            </p>
          </section>
          <section
            aria-labelledby="contact-app"
            className="rounded-xl border border-border bg-surface p-6"
          >
            <h2 id="contact-app" className="text-lg font-semibold">
              Already a customer?
            </h2>
            <p className="mt-2 text-muted">
              Sign in and open Help and support in the app to reach us. An Administrator can also
              grant our team time-limited access (Settings, Support access) so we can look at a
              problem with you.
            </p>
            <p className="mt-4">
              <a
                href={appLinks.help}
                className={buttonClass('secondary')}
                data-testid="contact-app-help"
              >
                Open Help and support in the app
              </a>
            </p>
          </section>
          <section
            aria-labelledby="contact-guides"
            className="rounded-xl border border-border bg-surface p-6"
          >
            <h2 id="contact-guides" className="text-lg font-semibold">
              Guides
            </h2>
            <p className="mt-2 text-muted">
              Step-by-step help for importing, labels, loaner days, stocktakes and more.
            </p>
            <p className="mt-4">
              <Link href="/help/" className={buttonClass('secondary')}>
                Open the guides
              </Link>
            </p>
          </section>
        </div>
        <address className="mt-10 text-base not-italic text-muted">
          {companyName}
          <br />
          {contactAddress}
        </address>
      </Container>
    </>
  );
}
