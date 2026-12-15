import { asLanguage, type LangParams } from '@/i18n/route';
import { DeleteAccountView, deleteAccountMetadata } from '@/views/delete-account';

export async function generateMetadata({ params }: LangParams) {
  const lang = asLanguage((await params).lang);
  return deleteAccountMetadata(lang);
}

export default async function Page({ params }: LangParams) {
  return <DeleteAccountView lang={asLanguage((await params).lang)} />;
}
