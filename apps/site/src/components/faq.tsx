import { getTranslator, type SiteLanguage } from '@/i18n';

/**
 * Questions and answers of the home and pricing pages as native disclosures (keyboard and screen reader friendly
 * without script). Plain facts of the product and plans (docs/FEATURES.md, plans.ts); texts `faq.*` of the catalogue.
 */
export function Faq({ lang, headingId = 'faq' }: { lang: SiteLanguage; headingId?: string }) {
  const { t, keys } = getTranslator(lang);
  return (
    <section aria-labelledby={headingId} className="mx-auto w-full max-w-3xl px-4 py-16 sm:px-6">
      <h2 id={headingId} className="text-2xl font-semibold tracking-tight sm:text-3xl">
        {t('faq.title')}
      </h2>
      <div className="mt-6 divide-y divide-border rounded-xl border border-border bg-surface">
        {keys('faq.items').map((key) => (
          <details key={key} className="group px-5 py-4">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-medium [&::-webkit-details-marker]:hidden">
              {t(`faq.items.${key}.q`)}
              <span
                aria-hidden="true"
                className="text-muted transition-transform group-open:rotate-45"
              >
                +
              </span>
            </summary>
            <p className="mt-3 text-muted">{t(`faq.items.${key}.a`)}</p>
          </details>
        ))}
      </div>
    </section>
  );
}
