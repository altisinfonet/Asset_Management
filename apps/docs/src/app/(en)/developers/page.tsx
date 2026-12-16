import { developerMetadata, DeveloperView } from '@/views/docs-pages';

export const metadata = developerMetadata('en', 'README');

export default function Page() {
  return <DeveloperView lang="en" slug="README" />;
}
