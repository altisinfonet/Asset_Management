import { apiMetadata, ApiView } from '@/views/api-pages';

export const metadata = apiMetadata('en');

export default function Page() {
  return <ApiView lang="en" />;
}
