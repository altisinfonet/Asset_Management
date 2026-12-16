import { homeMetadata, HomeView } from '@/views/docs-pages';

export const metadata = homeMetadata('en');

export default function Page() {
  return <HomeView lang="en" />;
}
