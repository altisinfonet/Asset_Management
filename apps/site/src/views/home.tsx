import Link from 'next/link';
import { appLinks, siteConfig } from '@site/config';
import { Faq } from '@/components/faq';
import { LivePrices, PlanPrice, TaxNote } from '@/components/live-prices';
import { Container, buttonClass } from '@/components/ui';
import { getTranslator, type SiteLanguage, type SiteTranslator } from '@/i18n';
import { fallbackPriceList, SITE_PLANS } from '@/lib/plans';
import { pageMetadata } from '@/lib/seo';

export function homeMetadata(lang: SiteLanguage) {
  return pageMetadata({
    lang,
    path: '/',
    title: null,
    description: getTranslator(lang).t('common.tagline'),
  });
}

/** The card's buttons may wrap: "Enregistrer une réparation" is longer than half the card. */
const WRAP = 'h-auto! min-h-10 whitespace-normal! py-1.5 text-center leading-tight';

/** A small drawing of a scanned asset card (decorative). */
function HeroCard({ t }: { t: SiteTranslator['t'] }) {
  return (
    <div aria-hidden="true" className="relative mx-auto w-full max-w-sm">
      <div className="rounded-2xl border border-border bg-surface p-5 shadow-lg">
        <div className="flex items-center justify-between">
          <span className="rounded-md bg-primary-subtle px-2 py-1 font-mono text-sm font-semibold text-primary-text">
            TAB-101
          </span>
          <span className="rounded-full bg-success-subtle px-2.5 py-0.5 text-xs font-medium text-success-text">
            {t('home.card.status')}
          </span>
        </div>
        <p className="mt-4 text-lg font-semibold">{t('home.card.name')}</p>
        <p className="text-sm text-muted">{t('home.card.place')}</p>
        <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
          <div className="rounded-lg bg-sunken p-3">
            <dt className="text-muted">{t('home.card.lastCheckIn')}</dt>
            <dd className="font-medium">{t('home.card.lastCheckInValue')}</dd>
          </div>
          <div className="rounded-lg bg-sunken p-3">
            <dt className="text-muted">{t('home.card.repairs')}</dt>
            <dd className="font-medium">{t('home.card.repairsValue')}</dd>
          </div>
        </dl>
        <div className="mt-4 grid grid-cols-2 gap-2">
          <span className={`${buttonClass('primary')} ${WRAP}`}>{t('home.card.checkOut')}</span>
          <span className={`${buttonClass('secondary')} ${WRAP}`}>{t('home.card.logRepair')}</span>
        </div>
      </div>
      <div className="absolute -start-4 -top-5 hidden rounded-xl border border-border bg-surface px-3 py-2 text-sm shadow-md sm:block">
        <span className="font-medium text-primary-text">{t('home.card.scanned')}</span>
      </div>
    </div>
  );
}

export function HomeView({ lang }: { lang: SiteLanguage }) {
  const tr = getTranslator(lang);
  const { t, keys, number, path } = tr;
  return (
    <>
      <section className="hero-glow border-b border-border" aria-labelledby="hero-title">
        <Container className="grid items-center gap-12 py-16 sm:py-24 lg:grid-cols-2">
          <div>
            <p className="text-sm font-semibold uppercase tracking-wide text-primary-text">
              {t('home.eyebrow')}
            </p>
            <h1 id="hero-title" className="mt-3 text-4xl font-semibold tracking-tight sm:text-5xl">
              {t('home.title')}
            </h1>
            <p className="mt-5 max-w-xl text-lg text-muted">{t('home.lead')}</p>
            <div className="mt-8 flex flex-wrap gap-3">
              <a
                href={appLinks.signup}
                className={buttonClass('primary', 'lg')}
                data-testid="cta-signup"
              >
                {t('common.startFree')}
              </a>
              <a
                href={appLinks.login}
                className={buttonClass('secondary', 'lg')}
                data-testid="cta-login"
              >
                {t('common.signIn')}
              </a>
            </div>
            <p className="mt-4 text-sm text-muted">
              {t('home.freeNote', { assets: number(SITE_PLANS[0]!.assets) })}
            </p>
          </div>
          <HeroCard t={t} />
        </Container>
      </section>

      <section aria-labelledby="features-title" className="py-16 sm:py-20">
        <Container>
          <h2 id="features-title" className="text-2xl font-semibold tracking-tight sm:text-3xl">
            {t('home.featuresTitle')}
          </h2>
          <p className="mt-3 max-w-2xl text-muted">{t('home.featuresLead')}</p>
          <ul className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {keys('features.areas').map((id) => (
              <li key={id} className="rounded-xl border border-border bg-surface p-5">
                <h3 className="font-semibold">
                  <Link href={path(`/features/#${id}`)} className="hover:text-primary-text">
                    {t(`features.areas.${id}.title`)}
                  </Link>
                </h3>
                <p className="mt-2 text-base text-muted">{t(`features.areas.${id}.short`)}</p>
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
            {t('home.howTitle')}
          </h2>
          <ol className="mt-10 grid gap-8 md:grid-cols-3">
            {keys('home.steps').map((step, i) => (
              <li key={step}>
                <span className="flex size-10 items-center justify-center rounded-full bg-primary text-md font-semibold text-primary-on">
                  {number(i + 1)}
                </span>
                <h3 className="mt-4 text-lg font-semibold">{t(`home.steps.${step}.title`)}</h3>
                <p className="mt-2 text-muted">{t(`home.steps.${step}.text`)}</p>
              </li>
            ))}
          </ol>
        </Container>
      </section>

      <section aria-labelledby="plans-title" className="py-16 sm:py-20">
        <Container>
          <h2 id="plans-title" className="text-2xl font-semibold tracking-tight sm:text-3xl">
            {t('home.plansTitle')}
          </h2>
          <p className="mt-3 max-w-2xl text-muted">{t('home.plansLead')}</p>
          {/* the app's prices in the visitor's currency (0.8.1), the build-time rupee prices until they arrive */}
          <LivePrices lang={lang} apiUrl={siteConfig.apiUrl} fallback={fallbackPriceList()}>
            <ul className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {SITE_PLANS.map((plan) => (
                <li key={plan.key} className="rounded-xl border border-border bg-surface p-5">
                  <h3 className="font-semibold">{t(`plans.${plan.key}.name`)}</h3>
                  <p className="mt-2 text-2xl font-semibold" data-testid={`home-price-${plan.key}`}>
                    {plan.byAgreement ? (
                      t('common.contactUs')
                    ) : (
                      <PlanPrice
                        plan={plan.key === 'starter' || plan.key === 'pro' ? plan.key : 'free'}
                        interval="monthly"
                        labels={{
                          perMonth: t('home.perMonth'),
                          perYear: t('pricing.table.perYear'),
                          plusGst: t('prices.plusGst'),
                          notAvailable: t('prices.notAvailable'),
                        }}
                        amountClassName=""
                        suffixClassName="text-base font-normal text-muted"
                      />
                    )}
                  </p>
                  <p className="mt-1 text-base text-muted">
                    {plan.byAgreement
                      ? t('home.assetsOrMore', { assets: number(plan.assets) })
                      : t('home.assetsUpTo', { assets: number(plan.assets) })}
                  </p>
                </li>
              ))}
            </ul>
            <TaxNote
              gst={t('prices.noteGst')}
              local={t('prices.noteLocal')}
              className="mt-4 text-sm text-muted"
            />
          </LivePrices>
          <p className="mt-6">
            <Link
              href={path('/pricing/')}
              className="font-medium text-primary-text underline underline-offset-2"
            >
              {t('home.comparePlans')}
            </Link>
          </p>
        </Container>
      </section>

      <div className="border-t border-border">
        <Faq lang={lang} />
      </div>

      <section aria-labelledby="cta-title" className="border-t border-border bg-surface py-16">
        <Container className="text-center">
          <h2 id="cta-title" className="text-2xl font-semibold tracking-tight sm:text-3xl">
            {t('home.ctaTitle')}
          </h2>
          <p className="mx-auto mt-3 max-w-xl text-muted">{t('home.ctaText')}</p>
          <div className="mt-8 flex flex-wrap justify-center gap-3">
            <a href={appLinks.signup} className={buttonClass('primary', 'lg')}>
              {t('common.startFree')}
            </a>
            <Link href={path('/features/')} className={buttonClass('secondary', 'lg')}>
              {t('home.seeAllFeatures')}
            </Link>
          </div>
        </Container>
      </section>
    </>
  );
}
