import { asLanguage, type LangParams } from '@/i18n/route';
import { SecurityView, securityMetadata } from '@/views/security';

export async function generateMetadata({ params }: LangParams) {
  const lang = asLanguage((await params).lang);
  return securityMetadata(lang);
}

export default async function Page({ params }: LangParams) {
  return <SecurityView lang={asLanguage((await params).lang)} />;
}
