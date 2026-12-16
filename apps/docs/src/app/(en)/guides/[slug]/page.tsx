import { listPages } from '@/lib/content';
import { guideMetadata, GuideView } from '@/views/docs-pages';

/** One page per file, rendered at build time; any other slug is a 404. */
export const dynamicParams = false;

export function generateStaticParams() {
  return listPages('guides')
    .map((p) => p.slug)
    .map((slug) => ({ slug }));
}

type Params = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Params) {
  return guideMetadata('en', (await params).slug);
}

export default async function Page({ params }: Params) {
  return <GuideView lang="en" slug={(await params).slug} />;
}
