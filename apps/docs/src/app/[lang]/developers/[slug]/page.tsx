import { asLanguage, langStaticParams } from '@/i18n/route';
import { developerMetadata, DeveloperView, developerSlugsForRoutes } from '@/views/docs-pages';

/** One page per file and language, rendered at build time; any other slug is a 404. */
export const dynamicParams = false;

export function generateStaticParams() {
  return langStaticParams().flatMap(({ lang }) =>
    developerSlugsForRoutes().map((slug) => ({ lang, slug })),
  );
}

type Params = { params: Promise<{ lang: string; slug: string }> };

export async function generateMetadata({ params }: Params) {
  const { lang, slug } = await params;
  return developerMetadata(asLanguage(lang), slug);
}

export default async function Page({ params }: Params) {
  const { lang, slug } = await params;
  return <DeveloperView lang={asLanguage(lang)} slug={slug} />;
}
