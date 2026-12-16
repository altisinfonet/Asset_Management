import { asLanguage, type LangParams } from '@/i18n/route';
import { developerMetadata, DeveloperView } from '@/views/docs-pages';

export async function generateMetadata({ params }: LangParams) {
  return developerMetadata(asLanguage((await params).lang), 'README');
}

export default async function Page({ params }: LangParams) {
  return <DeveloperView lang={asLanguage((await params).lang)} slug="README" />;
}
