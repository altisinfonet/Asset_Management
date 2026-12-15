import { asLanguage, type LangParams } from '@/i18n/route';
import { ContactView, contactMetadata } from '@/views/contact';

export async function generateMetadata({ params }: LangParams) {
  const lang = asLanguage((await params).lang);
  return contactMetadata(lang);
}

export default async function Page({ params }: LangParams) {
  return <ContactView lang={asLanguage((await params).lang)} />;
}
