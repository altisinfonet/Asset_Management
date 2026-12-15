import { DeleteAccountView, deleteAccountMetadata } from '@/views/delete-account';

export const metadata = deleteAccountMetadata('en');

export default function Page() {
  return <DeleteAccountView lang="en" />;
}
