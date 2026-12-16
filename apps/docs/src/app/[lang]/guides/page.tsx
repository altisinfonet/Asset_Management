import { asLanguage, type LangParams } from '@/i18n/route';
import { guidesIndexMetadata, GuidesIndexView } from '@/views/docs-pages';

export async function generateMetadata({ params }: LangParams) {
  return guidesIndexMetadata(asLanguage((await params).lang));
}

export default async function Page({ params }: LangParams) {
  return <GuidesIndexView lang={asLanguage((await params).lang)} />;
}
