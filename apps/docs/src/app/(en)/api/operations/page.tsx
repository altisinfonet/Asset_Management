import { operationsMetadata, OperationsView } from '@/views/api-pages';

export const metadata = operationsMetadata('en');

export default function Page() {
  return <OperationsView lang="en" />;
}
