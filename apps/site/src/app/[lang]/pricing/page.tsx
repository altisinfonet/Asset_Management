import { asLanguage, type LangParams } from '@/i18n/route';
import { PricingView, pricingMetadata } from '@/views/pricing';

export async function generateMetadata({ params }: LangParams) {
  const lang = asLanguage((await params).lang);
  return pricingMetadata(lang);
}

export default async function Page({ params }: LangParams) {
  return <PricingView lang={asLanguage((await params).lang)} />;
}
