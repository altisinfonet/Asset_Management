import { FeaturesView, featuresMetadata } from '@/views/features';

export const metadata = featuresMetadata('en');

export default function Page() {
  return <FeaturesView lang="en" />;
}
