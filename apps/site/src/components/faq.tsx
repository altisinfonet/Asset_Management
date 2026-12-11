import { faqItems } from '@/content/faq';

/** Questions and answers as native disclosures (keyboard and screen reader friendly without script). */
export function Faq({ headingId = 'faq' }: { headingId?: string }) {
  return (
    <section aria-labelledby={headingId} className="mx-auto w-full max-w-3xl px-4 py-16 sm:px-6">
      <h2 id={headingId} className="text-2xl font-semibold tracking-tight sm:text-3xl">
        Questions
      </h2>
      <div className="mt-6 divide-y divide-border rounded-xl border border-border bg-surface">
        {faqItems().map((item) => (
          <details key={item.q} className="group px-5 py-4">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-medium [&::-webkit-details-marker]:hidden">
              {item.q}
              <span
                aria-hidden="true"
                className="text-muted transition-transform group-open:rotate-45"
              >
                +
              </span>
            </summary>
            <p className="mt-3 text-muted">{item.a}</p>
          </details>
        ))}
      </div>
    </section>
  );
}
