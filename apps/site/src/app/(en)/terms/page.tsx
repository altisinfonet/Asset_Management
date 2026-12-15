import { TermsView, legalMetadata } from '@/views/legal';

export const metadata = legalMetadata('en', 'terms');

export default function Page() {
  return <TermsView lang="en" />;
}
