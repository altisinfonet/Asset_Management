import { Container, DraftBanner, PageHeader } from './ui';

export interface LegalSection {
  id: string;
  heading: string;
  paragraphs?: readonly string[];
  items?: readonly string[];
}

/**
 * A legal draft: the DRAFT FOR THE LAWYER banner, a title, a contents list and numbered sections. Text in [square
 * brackets] is a placeholder the founder or the lawyer fills in.
 */
export function LegalPage({
  title,
  lead,
  updated,
  sections,
}: {
  title: string;
  lead: string;
  updated: string;
  sections: readonly LegalSection[];
}) {
  return (
    <>
      <DraftBanner>
        This is a structure and plain-language draft prepared for review by a lawyer. It is not
        legal advice and not yet in force; text in [square brackets] is still to be filled in.
      </DraftBanner>
      <PageHeader title={title} lead={lead}>
        <p className="mt-4 text-sm text-muted">Last updated: {updated}</p>
      </PageHeader>
      <Container className="py-12 sm:py-16">
        <div className="grid gap-10 lg:grid-cols-[16rem_1fr]">
          <nav aria-label="Contents" className="lg:sticky lg:top-24 lg:self-start">
            <h2 className="text-sm font-semibold">Contents</h2>
            <ol className="mt-3 flex flex-col gap-1.5 text-sm">
              {sections.map((section, i) => (
                <li key={section.id}>
                  <a href={`#${section.id}`} className="text-muted hover:text-text">
                    {i + 1}. {section.heading}
                  </a>
                </li>
              ))}
            </ol>
          </nav>
          <div className="prose">
            {sections.map((section, i) => (
              <section key={section.id} id={section.id} aria-labelledby={`${section.id}-h`}>
                <h2 id={`${section.id}-h`} className="!mt-0">
                  {i + 1}. {section.heading}
                </h2>
                {section.paragraphs?.map((p) => (
                  <p key={p} className="mt-3">
                    {p}
                  </p>
                ))}
                {section.items ? (
                  <ul className="mt-3">
                    {section.items.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                ) : null}
              </section>
            ))}
          </div>
        </div>
      </Container>
    </>
  );
}
