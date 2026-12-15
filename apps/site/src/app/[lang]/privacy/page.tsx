import { asLanguage, type LangParams } from '@/i18n/route';
import { PrivacyView, legalMetadata } from '@/views/legal';

export async function generateMetadata({ params }: LangParams) {
  const lang = asLanguage((await params).lang);
  return legalMetadata(lang, 'privacy');
}

export default async function Page({ params }: LangParams) {
  return <PrivacyView lang={asLanguage((await params).lang)} />;
}
