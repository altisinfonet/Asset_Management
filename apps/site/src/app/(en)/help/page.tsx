import { HelpView, helpMetadata } from '@/views/help';

export const metadata = helpMetadata('en');

export default function Page() {
  return <HelpView lang="en" />;
}
