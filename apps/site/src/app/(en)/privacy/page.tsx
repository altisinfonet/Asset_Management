import { PrivacyView, legalMetadata } from '@/views/legal';

export const metadata = legalMetadata('en', 'privacy');

export default function Page() {
  return <PrivacyView lang="en" />;
}
