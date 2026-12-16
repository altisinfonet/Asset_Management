import { asLanguage, type LangParams } from '@/i18n/route';
import { apiMetadata, ApiView } from '@/views/api-pages';

export async function generateMetadata({ params }: LangParams) {
  return apiMetadata(asLanguage((await params).lang));
}

export default async function Page({ params }: LangParams) {
  return <ApiView lang={asLanguage((await params).lang)} />;
}
