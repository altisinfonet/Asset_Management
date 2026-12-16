import { changelogMetadata, ChangelogView } from '@/views/docs-pages';

export const metadata = changelogMetadata('en');

export default function Page() {
  return <ChangelogView lang="en" />;
}
