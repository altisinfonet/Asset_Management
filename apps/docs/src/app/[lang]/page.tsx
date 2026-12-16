import { asLanguage, type LangParams } from '@/i18n/route';
import { homeMetadata, HomeView } from '@/views/docs-pages';

export async function generateMetadata({ params }: LangParams) {
  return homeMetadata(asLanguage((await params).lang));
}

export default async function Page({ params }: LangParams) {
  return <HomeView lang={asLanguage((await params).lang)} />;
}
