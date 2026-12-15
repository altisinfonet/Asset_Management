import { asLanguage, type LangParams } from '@/i18n/route';
import { HelpView, helpMetadata } from '@/views/help';

export async function generateMetadata({ params }: LangParams) {
  const lang = asLanguage((await params).lang);
  return helpMetadata(lang);
}

export default async function Page({ params }: LangParams) {
  return <HelpView lang={asLanguage((await params).lang)} />;
}
