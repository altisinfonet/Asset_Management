import { developerMetadata, DeveloperView, developerSlugsForRoutes } from '@/views/docs-pages';

/** One page per file, rendered at build time; any other slug is a 404. */
export const dynamicParams = false;

export function generateStaticParams() {
  return developerSlugsForRoutes().map((slug) => ({ slug }));
}

type Params = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Params) {
  return developerMetadata('en', (await params).slug);
}

export default async function Page({ params }: Params) {
  return <DeveloperView lang="en" slug={(await params).slug} />;
}
