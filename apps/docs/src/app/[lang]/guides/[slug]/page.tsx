import { listPages } from '@/lib/content';
import { asLanguage, langStaticParams } from '@/i18n/route';
import { guideMetadata, GuideView } from '@/views/docs-pages';

/** One page per file and language, rendered at build time; any other slug is a 404. */
export const dynamicParams = false;

export function generateStaticParams() {
  return langStaticParams().flatMap(({ lang }) =>
    listPages('guides')
      .map((p) => p.slug)
      .map((slug) => ({ lang, slug })),
  );
}

type Params = { params: Promise<{ lang: string; slug: string }> };

export async function generateMetadata({ params }: Params) {
  const { lang, slug } = await params;
  return guideMetadata(asLanguage(lang), slug);
}

export default async function Page({ params }: Params) {
  const { lang, slug } = await params;
  return <GuideView lang={asLanguage(lang)} slug={slug} />;
}
