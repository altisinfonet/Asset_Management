import { asLanguage, type LangParams } from '@/i18n/route';
import { TermsView, legalMetadata } from '@/views/legal';

export async function generateMetadata({ params }: LangParams) {
  const lang = asLanguage((await params).lang);
  return legalMetadata(lang, 'terms');
}

export default async function Page({ params }: LangParams) {
  return <TermsView lang={asLanguage((await params).lang)} />;
}
