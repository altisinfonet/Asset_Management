import { asLanguage, type LangParams } from '@/i18n/route';
import { changelogMetadata, ChangelogView } from '@/views/docs-pages';

export async function generateMetadata({ params }: LangParams) {
  return changelogMetadata(asLanguage((await params).lang));
}

export default async function Page({ params }: LangParams) {
  return <ChangelogView lang={asLanguage((await params).lang)} />;
}
