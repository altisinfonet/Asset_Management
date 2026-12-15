import { asLanguage, type LangParams } from '@/i18n/route';
import { FeaturesView, featuresMetadata } from '@/views/features';

export async function generateMetadata({ params }: LangParams) {
  const lang = asLanguage((await params).lang);
  return featuresMetadata(lang);
}

export default async function Page({ params }: LangParams) {
  return <FeaturesView lang={asLanguage((await params).lang)} />;
}
