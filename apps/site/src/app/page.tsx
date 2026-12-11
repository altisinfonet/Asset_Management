import Link from 'next/link';
import { appLinks, siteConfig } from '@site/config';
import { Faq } from '@/components/faq';
import { Container, buttonClass } from '@/components/ui';
import { FEATURE_AREAS } from '@/content/features';
import { formatCount, formatInr, SITE_PLANS } from '@/lib/plans';
import { pageMetadata } from '@/lib/seo';

export const metadata = pageMetadata({
  path: '/',
  title: null,
  description: siteConfig.tagline,
});

const STEPS = [
  {
    title: 'Bring your list in',
    text: 'Import your spreadsheet, a Google Admin export or a Snipe-IT database. A dry run shows every problem before anything is saved.',
  },
  {
    title: 'Label everything',
    text: 'Print QR labels on the sheets you already have, stick them on and check that a scan finds each device.',
  },
  {
    title: 'Scan to lend, return and count',
    text: 'Scan a label with the phone or a USB scanner to check a device out, take it back, log a repair or run a stocktake.',
  },
];

/** A small drawing of a scanned asset card (decorative). */
function HeroCard() {
  return (
    <div aria-hidden="true" className="relative mx-auto w-full max-w-sm">
      <div className="rounded-2xl border border-border bg-surface p-5 shadow-lg">
        <div className="flex items-center justify-between">
          <span className="rounded-md bg-primary-subtle px-2 py-1 font-mono text-sm font-semibold text-primary-text">
            TAB-101
          </span>
          <span className="rounded-full bg-success-subtle px-2.5 py-0.5 text-xs font-medium text-success-text">
            Ready to lend
          </span>
        </div>
        <p className="mt-4 text-lg font-semibold">Science tablet 1</p>
        <p className="text-sm text-muted">Lab 2, North building</p>
        <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
          <div className="rounded-lg bg-sunken p-3">
            <dt className="text-muted">Last check-in</dt>
            <dd className="font-medium">Today, 09:40</dd>
          </div>
          <div className="rounded-lg bg-sunken p-3">
            <dt className="text-muted">Repairs</dt>
            <dd className="font-medium">None open</dd>
          </div>
        </dl>
        <div className="mt-4 grid grid-cols-2 gap-2">
          <span className={buttonClass('primary')}>Check out</span>
          <span className={buttonClass('secondary')}>Log repair</span>
        </div>
      </div>
      <div className="absolute -left-4 -top-5 hidden rounded-xl border border-border bg-surface px-3 py-2 text-sm shadow-md sm:block">
        <span className="font-medium text-primary-text">Label scanned</span>
      </div>
    </div>
  );
}

export default function HomePage() {
  const name = siteConfig.productName;
  return (
    <>
      <section className="hero-glow border-b border-border" aria-labelledby="hero-title">
        <Container className="grid items-center gap-12 py-16 sm:py-24 lg:grid-cols-2">
          <div>
            <p className="text-sm font-semibold uppercase tracking-wide text-primary-text">
              For schools, nonprofits and small organisations
            </p>
            <h1 id="hero-title" className="mt-3 text-4xl font-semibold tracking-tight sm:text-5xl">
              Know where every device is.
            </h1>
            <p className="mt-5 max-w-xl text-lg text-muted">
              {name} is a simple asset register for the laptops, tablets and equipment you lend,
              move and count. Stick a QR label on each one and scan it with your phone to check it
              out, take it back, log a repair or run a stocktake.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <a
                href={appLinks.signup}
                className={buttonClass('primary', 'lg')}
                data-testid="cta-signup"
              >
                Start free
              </a>
              <a
                href={appLinks.login}
                className={buttonClass('secondary', 'lg')}
                data-testid="cta-login"
              >
                Sign in
              </a>
            </div>
            <p className="mt-4 text-sm text-muted">
              Free for up to {formatCount(SITE_PLANS[0]!.assets)} active assets, with unlimited
              users.
            </p>
          </div>
          <HeroCard />
        </Container>
      </section>

      <section aria-labelledby="features-title" className="py-16 sm:py-20">
        <Container>
          <h2 id="features-title" className="text-2xl font-semibold tracking-tight sm:text-3xl">
            Everything a small IT team needs, nothing it does not
          </h2>
          <p className="mt-3 max-w-2xl text-muted">
            One place for your devices, the people who hold them and what happened to them.
          </p>
          <ul className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {FEATURE_AREAS.map((area) => (
              <li key={area.id} className="rounded-xl border border-border bg-surface p-5">
                <h3 className="font-semibold">
                  <Link href={`/features/#${area.id}`} className="hover:text-primary-text">
                    {area.title}
                  </Link>
                </h3>
                <p className="mt-2 text-base text-muted">{area.short}</p>
              </li>
            ))}
          </ul>
        </Container>
      </section>

      <section
        aria-labelledby="how-title"
        className="border-y border-border bg-surface py-16 sm:py-20"
      >
        <Container>
          <h2 id="how-title" className="text-2xl font-semibold tracking-tight sm:text-3xl">
            How it works
          </h2>
          <ol className="mt-10 grid gap-8 md:grid-cols-3">
            {STEPS.map((step, i) => (
              <li key={step.title}>
                <span className="flex size-10 items-center justify-center rounded-full bg-primary text-md font-semibold text-primary-on">
                  {i + 1}
                </span>
                <h3 className="mt-4 text-lg font-semibold">{step.title}</h3>
                <p className="mt-2 text-muted">{step.text}</p>
              </li>
            ))}
          </ol>
        </Container>
      </section>

      <section aria-labelledby="plans-title" className="py-16 sm:py-20">
        <Container>
          <h2 id="plans-title" className="text-2xl font-semibold tracking-tight sm:text-3xl">
            Plans that count only active assets
          </h2>
          <p className="mt-3 max-w-2xl text-muted">
            Unlimited users and the API on every plan. Retired, disposed and archived assets never
            count.
          </p>
          <ul className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {SITE_PLANS.map((plan) => (
              <li key={plan.key} className="rounded-xl border border-border bg-surface p-5">
                <h3 className="font-semibold">{plan.name}</h3>
                <p className="mt-2 text-2xl font-semibold">
                  {plan.byAgreement
                    ? 'Contact us'
                    : plan.price
                      ? formatInr(plan.price.monthly)
                      : formatInr(0)}
                  {plan.price ? (
                    <span className="text-base font-normal text-muted"> a month + GST</span>
                  ) : null}
                </p>
                <p className="mt-1 text-base text-muted">
                  {plan.byAgreement
                    ? `${formatCount(plan.assets)}+ active assets`
                    : `Up to ${formatCount(plan.assets)} active assets`}
                </p>
              </li>
            ))}
          </ul>
          <p className="mt-6">
            <Link
              href="/pricing/"
              className="font-medium text-primary-text underline underline-offset-2"
            >
              Compare the plans
            </Link>
          </p>
        </Container>
      </section>

      <div className="border-t border-border">
        <Faq />
      </div>

      <section aria-labelledby="cta-title" className="border-t border-border bg-surface py-16">
        <Container className="text-center">
          <h2 id="cta-title" className="text-2xl font-semibold tracking-tight sm:text-3xl">
            Start with your first room today
          </h2>
          <p className="mx-auto mt-3 max-w-xl text-muted">
            Create your organisation on the Free plan in a few minutes. Upgrade when you outgrow it.
          </p>
          <div className="mt-8 flex flex-wrap justify-center gap-3">
            <a href={appLinks.signup} className={buttonClass('primary', 'lg')}>
              Start free
            </a>
            <Link href="/features/" className={buttonClass('secondary', 'lg')}>
              See all features
            </Link>
          </div>
        </Container>
      </section>
    </>
  );
}
