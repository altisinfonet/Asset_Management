import { asLanguage, type LangParams } from '@/i18n/route';
import { HomeView, homeMetadata } from '@/views/home';

export async function generateMetadata({ params }: LangParams) {
  const lang = asLanguage((await params).lang);
  return homeMetadata(lang);
}

export default async function Page({ params }: LangParams) {
  return <HomeView lang={asLanguage((await params).lang)} />;
}
