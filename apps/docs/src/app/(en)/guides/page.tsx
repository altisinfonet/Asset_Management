import { guidesIndexMetadata, GuidesIndexView } from '@/views/docs-pages';

export const metadata = guidesIndexMetadata('en');

export default function Page() {
  return <GuidesIndexView lang="en" />;
}
