import { asLanguage, type LangParams } from '@/i18n/route';
import { operationsMetadata, OperationsView } from '@/views/api-pages';

export async function generateMetadata({ params }: LangParams) {
  return operationsMetadata(asLanguage((await params).lang));
}

export default async function Page({ params }: LangParams) {
  return <OperationsView lang={asLanguage((await params).lang)} />;
}
